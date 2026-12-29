import type { DataSource } from 'typeorm';

import { InvalidRequestError } from '../../../utils/errorHandler';
import AuthTokenEntity, { type AuthTokenType } from './auth-token.entity';
import UserEntity from '../user/user.entity';

export type AuthUserUpdate =
    | { passwordHash: string }
    | { emailVerified: true };

export const createAuthTokenConsumer =
    (dataSource: Pick<DataSource, 'transaction'>) =>
    async (
        tokenHash: string,
        tokenType: AuthTokenType,
        consumedAt: Date,
        userUpdate: AuthUserUpdate
    ): Promise<void> => {
        await dataSource.transaction(async (manager) => {
            const result = await manager
                .createQueryBuilder()
                .update(AuthTokenEntity)
                .set({ usedAt: consumedAt })
                .where(
                    '"token_hash" = :tokenHash AND "token_type" = :tokenType AND "used_at" IS NULL AND "expires_at" > :consumedAt',
                    { tokenHash, tokenType, consumedAt }
                )
                .execute();

            if (result.affected !== 1) {
                throw new InvalidRequestError('Invalid or expired token', 400);
            }

            const token = await manager.findOne(AuthTokenEntity, {
                where: { tokenHash, tokenType },
            });

            if (!token) {
                throw new InvalidRequestError('Invalid or expired token', 400);
            }

            const updatedUser = await manager.update(
                UserEntity,
                { id: token.userId },
                userUpdate
            );

            if (updatedUser.affected !== 1) {
                throw new InvalidRequestError('Invalid or expired token', 400);
            }
        });
    };
