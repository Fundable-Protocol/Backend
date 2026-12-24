import { QueryFailedError, type Repository } from 'typeorm';

import UserEntity from './user.entity';
import WalletEntity from '../wallet/wallet.entity';
import type { ListUsersQuery, UpdateUserInput } from './user.validation';

export type SafeUser = {
    id: string;
    username: string;
    email: string;
    campaignCount: number;
    createdAt: Date;
    updatedAt: Date;
};

export type SafeWallet = {
    id: string;
    address: string;
    network: WalletEntity['network'];
    chainId: string;
    chainName: string;
    createdAt: Date;
    updatedAt: Date;
};

export type UserProfile = SafeUser & {
    wallets: SafeWallet[];
};

export const serializeUser = (user: UserEntity): SafeUser => ({
    id: user.id,
    username: user.username,
    email: user.email,
    campaignCount: user.campaignCount ?? 0,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
});

export const serializeWallet = (wallet: WalletEntity): SafeWallet => ({
    id: wallet.id,
    address: wallet.address,
    network: wallet.network,
    chainId: wallet.chainId,
    chainName: wallet.chainName,
    createdAt: wallet.createdAt,
    updatedAt: wallet.updatedAt,
});

export class UserService {
    private readonly userRepository: Repository<UserEntity>;
    private readonly walletRepository: Repository<WalletEntity>;

    constructor(
        userRepository: Repository<UserEntity>,
        walletRepository: Repository<WalletEntity>
    ) {
        this.userRepository = userRepository;
        this.walletRepository = walletRepository;
    }

    async getProfile(userId: string, walletAddress?: string): Promise<UserProfile> {
        const user = await this.userRepository.findOne({ where: { id: userId } });
        if (!user) {
            const error = new Error('User not found');
            (error as { code?: string }).code = 'USER_NOT_FOUND';
            throw error;
        }

        const wallets = walletAddress
            ? await this.walletRepository.find({ where: { address: walletAddress } })
            : [];

        return {
            ...serializeUser(user),
            wallets: wallets.map(serializeWallet),
        };
    }

    async updateProfile(userId: string, input: UpdateUserInput): Promise<SafeUser> {
        try {
            await this.userRepository.update({ id: userId }, { username: input.username });
        } catch (error) {
            if (
                (error instanceof QueryFailedError ||
                    (error as { name?: string })?.name === 'QueryFailedError') &&
                (error as { code?: string })?.code === '23505'
            ) {
                const duplicateError = new Error('Username is already taken');
                (duplicateError as { code?: string }).code = 'USERNAME_TAKEN';
                throw duplicateError;
            }
            throw error;
        }

        const updatedUser = await this.userRepository.findOne({ where: { id: userId } });
        if (!updatedUser) {
            const error = new Error('User not found');
            (error as { code?: string }).code = 'USER_NOT_FOUND';
            throw error;
        }

        return serializeUser(updatedUser);
    }

    async listUsers(query: ListUsersQuery) {
        const skip = (query.page - 1) * query.limit;
        const [users, total] = await this.userRepository.findAndCount({
            order: { createdAt: 'DESC' },
            skip,
            take: query.limit,
        });

        return {
            data: users.map(serializeUser),
            meta: {
                page: query.page,
                limit: query.limit,
                totalRows: total,
                totalPages: Math.ceil(total / query.limit),
            },
        };
    }
}
