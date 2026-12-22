import { createHmac, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { QueryFailedError, type Repository } from 'typeorm';
import type { TypedData } from 'starknet';

import appConfigs from '../../../config';
import { Network } from '../../../types/enums';
import { uuid } from '../../../utils';
import type UserEntity from '../user/user.entity';
import type WalletEntity from '../wallet/wallet.entity';
import {
    isValidStarknetAddress,
    normalizeWalletAddress,
} from '../wallet/wallet.validations';
import type {
    LoginInput,
    RegisterInput,
    WalletVerifyInput,
} from './auth.validation';
import {
    buildStarknetTypedData,
    VerifierUnavailableError,
    type WalletSignatureVerifier,
} from './walletVerifier';

export const WALLET_NONCE_TTL_MS = 5 * 60 * 1000;
export const TOKEN_TTL = '2d';
export const DEFAULT_USER_ROLE = 'user';

export class AuthError extends Error {
    constructor(
        public readonly code: string,
        public readonly status: number,
        message: string
    ) {
        super(message);
        this.name = 'AuthError';
    }
}

export type WalletNonceRecord = {
    nonce: string;
    address: string;
    message: string;
    expiresAt: Date;
};

/**
 * Storage for wallet login challenges. `consume` must be atomic: it marks an
 * unexpired, unused challenge as used and returns it, or returns null. That is
 * what makes a challenge single-use across concurrent requests and instances.
 */
export interface WalletNonceStore {
    create(record: WalletNonceRecord): Promise<void>;
    consume(
        nonce: string,
        address: string,
        now: Date
    ): Promise<WalletNonceRecord | null>;
}

export type PublicUser = {
    id: string;
    email: string | null;
    username: string;
    role: string;
    wallet_address: string | null;
};

export type AuthResult = { token: string; user: PublicUser };

export type WalletChallenge = {
    nonce: string;
    message: string;
    expiresAt: Date;
    typedData?: TypedData;
};

// Pre-hashing with an HMAC keyed by the pepper both mixes in the server-side
// secret and sidesteps bcrypt's 72-byte input limit.
const prehash = (password: string) =>
    createHmac('sha256', appConfigs.authConfig.hashPepper)
        .update(password)
        .digest('base64');

export const hashPassword = (password: string) =>
    bcrypt.hash(prehash(password), appConfigs.authConfig.saltRound);

export const verifyPassword = (password: string, hash: string) =>
    bcrypt.compare(prehash(password), hash);

let dummyHash: Promise<string> | undefined;
// Compared against when the email is unknown so login timing does not reveal
// which emails are registered.
const getDummyHash = () =>
    (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

const isUniqueViolation = (error: unknown) =>
    (error instanceof QueryFailedError ||
        (error as { name?: string })?.name === 'QueryFailedError') &&
    (error as { code?: string }).code === '23505';

export const buildWalletChallengeMessage = (args: {
    address: string;
    nonce: string;
    issuedAt: Date;
    expiresAt: Date;
}) =>
    [
        'Sign in to Fundable',
        `Address: ${args.address}`,
        `Nonce: ${args.nonce}`,
        `Issued At: ${args.issuedAt.toISOString()}`,
        `Expires At: ${args.expiresAt.toISOString()}`,
    ].join('\n');

export class AuthService {
    constructor(
        private readonly userRepository: Repository<UserEntity>,
        private readonly walletRepository: Repository<WalletEntity>,
        private readonly nonceStore: WalletNonceStore,
        private readonly verifySignature: WalletSignatureVerifier,
        private readonly now: () => Date = () => new Date()
    ) {}

    async register(input: RegisterInput): Promise<AuthResult> {
        const existing = await this.userRepository.findOne({
            where: { email: input.email },
        });
        if (existing) throw this.emailTaken();

        const passwordHash = await hashPassword(input.password);
        let user: UserEntity;
        try {
            user = await this.userRepository.save(
                this.userRepository.create({
                    id: uuid(),
                    email: input.email,
                    username: input.username ?? input.email.split('@')[0],
                    passwordHash,
                    role: DEFAULT_USER_ROLE,
                })
            );
        } catch (error) {
            if (isUniqueViolation(error)) throw this.emailTaken();
            throw error;
        }

        return this.issue(user, null);
    }

    async login(input: LoginInput): Promise<AuthResult> {
        const user = await this.userRepository.findOne({
            where: { email: input.email },
        });

        const hash = user?.passwordHash ?? (await getDummyHash());
        const matches = await verifyPassword(input.password, hash);
        if (!user || !user.passwordHash || !matches) {
            throw new AuthError(
                'INVALID_CREDENTIALS',
                401,
                'Invalid email or password'
            );
        }

        const wallet = await this.walletRepository.findOne({
            where: { userId: user.id },
        });
        return this.issue(user, wallet?.address ?? null);
    }

    async createWalletChallenge(rawAddress: string): Promise<WalletChallenge> {
        const address = normalizeWalletAddress(rawAddress);
        const issuedAt = this.now();
        const expiresAt = new Date(issuedAt.getTime() + WALLET_NONCE_TTL_MS);
        const nonce = randomBytes(16).toString('hex');
        const message = buildWalletChallengeMessage({
            address,
            nonce,
            issuedAt,
            expiresAt,
        });

        await this.nonceStore.create({ nonce, address, message, expiresAt });

        return {
            nonce,
            message,
            expiresAt,
            ...(isValidStarknetAddress(address)
                ? { typedData: buildStarknetTypedData({ nonce, expiresAt }) }
                : {}),
        };
    }

    async verifyWallet(input: WalletVerifyInput): Promise<AuthResult> {
        const address = normalizeWalletAddress(input.address);

        // Consumed before the signature is checked so a challenge can never be
        // attempted twice, whether or not the first attempt succeeded.
        const challenge = await this.nonceStore.consume(
            input.nonce,
            address,
            this.now()
        );
        if (!challenge) {
            throw new AuthError(
                'NONCE_INVALID',
                401,
                'Nonce is invalid, expired, or already used'
            );
        }

        let valid: boolean;
        try {
            valid = await this.verifySignature({
                address,
                message: challenge.message,
                nonce: challenge.nonce,
                expiresAt: challenge.expiresAt,
                signature: input.signature,
            });
        } catch (error) {
            if (error instanceof VerifierUnavailableError) {
                throw new AuthError(error.code, 503, error.message);
            }
            throw error;
        }
        if (!valid) {
            throw new AuthError(
                'SIGNATURE_INVALID',
                401,
                'Signature does not match the wallet address'
            );
        }

        const wallet = await this.findOrCreateWallet(address, input.network);
        const user = await this.findOrCreateWalletUser(wallet);
        return this.issue(user, wallet.address);
    }

    private async findOrCreateWallet(
        address: string,
        network?: Network
    ): Promise<WalletEntity> {
        const existing = await this.walletRepository.findOne({
            where: { address },
        });
        if (existing) return existing;

        const starknet = isValidStarknetAddress(address);
        const chainName = starknet ? 'starknet' : 'stellar';
        const resolvedNetwork =
            network ?? (starknet ? Network.MAINNET : Network.STELLAR_MAINNET);

        try {
            return await this.walletRepository.save(
                this.walletRepository.create({
                    address,
                    network: resolvedNetwork,
                    chainId: `${chainName}-${resolvedNetwork}`,
                    chainName,
                    balance: '0',
                    userId: null,
                })
            );
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            const raced = await this.walletRepository.findOne({
                where: { address },
            });
            if (!raced) throw error;
            return raced;
        }
    }

    private async findOrCreateWalletUser(
        wallet: WalletEntity
    ): Promise<UserEntity> {
        if (wallet.userId) {
            const user = await this.userRepository.findOne({
                where: { id: wallet.userId },
            });
            if (user) return user;
        }

        const user = await this.userRepository.save(
            this.userRepository.create({
                id: uuid(),
                email: null,
                passwordHash: null,
                username: `wallet_${wallet.address.slice(0, 10)}`,
                role: DEFAULT_USER_ROLE,
            })
        );
        wallet.userId = user.id;
        await this.walletRepository.save(wallet);
        return user;
    }

    private emailTaken() {
        return new AuthError(
            'EMAIL_ALREADY_REGISTERED',
            409,
            'Email is already registered'
        );
    }

    private issue(user: UserEntity, walletAddress: string | null): AuthResult {
        const token = jwt.sign(
            {
                sub: user.id,
                email: user.email ?? undefined,
                walletAddress: walletAddress ?? undefined,
                role: user.role,
            },
            appConfigs.authConfig.jwtSecret,
            { expiresIn: TOKEN_TTL }
        );

        return {
            token,
            user: {
                id: user.id,
                email: user.email,
                username: user.username,
                role: user.role,
                wallet_address: walletAddress,
            },
        };
    }
}
