import { randomBytes, createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
    IsNull,
    type DeepPartial,
    type FindOptionsWhere,
    type QueryDeepPartialEntity,
    type Repository,
    type UpdateResult,
} from 'typeorm';

import { AppError } from '../../../utils/errorHandler';
import logger from '../../../utils/logger';
import type { AuthTokenEntity, AuthTokenType } from './auth-token.entity';
import type { AuthUserUpdate } from './auth.persistence';
import type { UserEntity } from '../user/user.entity';

export const AUTH_TOKEN_TTL_MS = 30 * 60 * 1000;

export type AuthEmail = {
    to: string;
    subject: string;
    text: string;
};

export type AuthEmailSender = (email: AuthEmail) => Promise<void>;

export type AuthTokenConsumer = (
    tokenHash: string,
    tokenType: AuthTokenType,
    consumedAt: Date,
    userUpdate: AuthUserUpdate
) => Promise<void>;

type AuthTokenRepository = {
    create: (token: DeepPartial<AuthTokenEntity>) => AuthTokenEntity;
    save: (token: AuthTokenEntity) => Promise<AuthTokenEntity>;
    update: (
        criteria: FindOptionsWhere<AuthTokenEntity>,
        partial: QueryDeepPartialEntity<AuthTokenEntity>
    ) => Promise<UpdateResult>;
};

type AuthServiceDependencies = {
    users: Pick<Repository<UserEntity>, 'findOne'>;
    tokens: AuthTokenRepository;
    sendEmail: AuthEmailSender;
    consumeToken: AuthTokenConsumer;
    frontendUrl: string;
    now?: () => Date;
    createRawToken?: () => string;
};

export const hashAuthToken = (token: string) =>
    createHash('sha256').update(token).digest('hex');

export const createRawAuthToken = () =>
    randomBytes(32).toString('base64url');

export class AuthService {
    private readonly now: () => Date;
    private readonly createRawToken: () => string;

    constructor(private readonly dependencies: AuthServiceDependencies) {
        this.now = dependencies.now ?? (() => new Date());
        this.createRawToken = dependencies.createRawToken ?? createRawAuthToken;
    }

    async requestPasswordReset(email: string): Promise<void> {
        const user = await this.dependencies.users.findOne({
            where: { email: email.trim().toLowerCase() },
        });

        if (user) {
            await this.issueToken(user, 'password_reset');
        }
    }

    async requestEmailVerification(email: string): Promise<void> {
        const user = await this.dependencies.users.findOne({
            where: { email: email.trim().toLowerCase() },
        });

        if (user && !user.emailVerified) {
            await this.issueToken(user, 'email_verification');
        }
    }

    async resetPassword(token: string, password: string): Promise<void> {
        const passwordHash = await bcrypt.hash(password, 12);
        await this.dependencies.consumeToken(
            hashAuthToken(token),
            'password_reset',
            this.now(),
            { passwordHash }
        );
    }

    async verifyEmail(token: string): Promise<void> {
        await this.dependencies.consumeToken(
            hashAuthToken(token),
            'email_verification',
            this.now(),
            { emailVerified: true }
        );
    }

    private async issueToken(
        user: UserEntity,
        tokenType: AuthTokenType
    ): Promise<void> {
        const now = this.now();
        const rawToken = this.createRawToken();
        const tokenHash = hashAuthToken(rawToken);

        await this.dependencies.tokens.update(
            { userId: user.id, tokenType, usedAt: IsNull() },
            { usedAt: now }
        );
        await this.dependencies.tokens.save(
            this.dependencies.tokens.create({
                userId: user.id,
                tokenType,
                tokenHash,
                expiresAt: new Date(now.getTime() + AUTH_TOKEN_TTL_MS),
                usedAt: null,
            })
        );

        try {
            const actionUrl = new URL(
                tokenType === 'password_reset'
                    ? '/reset-password'
                    : '/verify-email',
                this.dependencies.frontendUrl
            );
            actionUrl.searchParams.set('token', rawToken);

            await this.dependencies.sendEmail({
                to: user.email,
                subject:
                    tokenType === 'password_reset'
                        ? 'Reset your Fundable password'
                        : 'Verify your Fundable email',
                text: `Use this one-time link within 30 minutes: ${actionUrl.toString()}`,
            });
        } catch (error) {
            await this.dependencies.tokens.update(
                { tokenHash, usedAt: IsNull() },
                { usedAt: this.now() }
            );
            logger.error('Authentication email delivery failed', {
                userId: user.id,
                tokenType,
                error: error instanceof Error ? error.message : String(error),
            });
            throw new AppError({
                name: 'AuthenticationEmailDeliveryError',
                httpCode: 503,
                message: 'Unable to send authentication email',
                type: 'API',
            });
        }
    }
}
