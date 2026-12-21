import assert from 'node:assert/strict';
import test from 'node:test';
import type { DeepPartial } from 'typeorm';

import type AuthTokenEntity from '../components/v1/auth/auth-token.entity';
import type { AuthEmail } from '../components/v1/auth/auth.service';
import type { AuthUserUpdate } from '../components/v1/auth/auth.persistence';

const now = new Date('2026-12-21T12:00:00.000Z');
const rawToken = 'test-token-value';

const loadAuthModules = async () => {
    process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
    process.env.DATABASE_PORT ||= '5432';
    process.env.JWT_SECRET ||= 'test_jwt_secret_at_least_32_characters';
    process.env.HASH_PEPPER ||= 'test_hash_pepper_at_least_16';

    const [
        { default: TokenEntity },
        { AuthService, AUTH_TOKEN_TTL_MS, createRawAuthToken, hashAuthToken },
        { InvalidRequestError },
        { default: UserEntityClass },
    ] = await Promise.all([
        import('../components/v1/auth/auth-token.entity'),
        import('../components/v1/auth/auth.service'),
        import('../utils/errorHandler'),
        import('../components/v1/user/user.entity'),
    ]);

    return {
        TokenEntity,
        AuthService,
        AUTH_TOKEN_TTL_MS,
        createRawAuthToken,
        hashAuthToken,
        InvalidRequestError,
        UserEntityClass,
    };
};

test('raw token generation uses 32 random bytes', async () => {
    const { createRawAuthToken } = await loadAuthModules();

    assert.equal(
        Buffer.from(createRawAuthToken(), 'base64url').byteLength,
        32
    );
});

const makeService = (options?: { emailVerified?: boolean }) =>
    loadAuthModules().then((modules) => {
        const user = Object.assign(new modules.UserEntityClass(), {
            id: 'user-1',
            username: 'test-user',
            email: 'user@example.com',
            emailVerified: options?.emailVerified ?? false,
        });
        const savedTokens: AuthTokenEntity[] = [];
        const sentEmails: AuthEmail[] = [];
        const appliedUpdates: AuthUserUpdate[] = [];
        let currentTime = now;

        const tokenRepository = {
            create: (value: DeepPartial<AuthTokenEntity>) =>
                Object.assign(new modules.TokenEntity(), value),
            save: async (token: AuthTokenEntity) => {
                savedTokens.push(token);
                return token;
            },
            update: async () => ({
                affected: 0,
                raw: [],
                generatedMaps: [],
            }),
        };

        const service = new modules.AuthService({
            users: { findOne: async () => user },
            tokens: tokenRepository,
            sendEmail: async (email) => {
                sentEmails.push(email);
            },
            consumeToken: async (
                tokenHash,
                tokenType,
                consumedAt,
                userUpdate
            ) => {
                const token = savedTokens.find(
                    (record) =>
                        record.tokenHash === tokenHash &&
                        record.tokenType === tokenType
                );

                if (
                    !token ||
                    token.usedAt ||
                    token.expiresAt <= consumedAt
                ) {
                    throw new modules.InvalidRequestError(
                        'Invalid or expired token',
                        400
                    );
                }

                token.usedAt = consumedAt;
                Object.assign(user, userUpdate);
                appliedUpdates.push(userUpdate);
            },
            frontendUrl: 'https://fundable.example',
            now: () => currentTime,
            createRawToken: () => rawToken,
        });

        return {
            ...modules,
            service,
            user,
            savedTokens,
            sentEmails,
            appliedUpdates,
            advanceTime: (time: Date) => {
                currentTime = time;
            },
        };
    });

test('reset token email stores only a 30-minute SHA-256 token hash', async () => {
    const {
        service,
        savedTokens,
        sentEmails,
        hashAuthToken,
        AUTH_TOKEN_TTL_MS,
    } = await makeService();

    await service.requestPasswordReset(' USER@example.com ');

    assert.equal(savedTokens.length, 1);
    assert.equal(savedTokens[0].tokenHash, hashAuthToken(rawToken));
    assert.notEqual(savedTokens[0].tokenHash, rawToken);
    assert.equal(
        savedTokens[0].expiresAt.getTime() - now.getTime(),
        AUTH_TOKEN_TTL_MS
    );
    assert.match(sentEmails[0].text, /token=test-token-value/);
});

test('password reset stores a bcrypt hash and consumes the reset token', async () => {
    const { service, user, savedTokens } = await makeService();
    const password = 'a-long-test-password';

    await service.requestPasswordReset(user.email);
    await service.resetPassword(rawToken, password);

    const { default: bcrypt } = await import('bcryptjs');
    assert.equal(await bcrypt.compare(password, user.passwordHash ?? ''), true);
    assert.ok(savedTokens[0].usedAt);
});

test('verification consumes its token once and updates the email state', async () => {
    const { service, user } = await makeService();
    await service.requestEmailVerification(user.email);

    await service.verifyEmail(rawToken);
    assert.equal(user.emailVerified, true);

    await assert.rejects(service.verifyEmail(rawToken), {
        message: 'Invalid or expired token',
    });
});

test('expired tokens are rejected without applying the requested update', async () => {
    const { service, user, advanceTime, AUTH_TOKEN_TTL_MS } =
        await makeService();
    await service.requestEmailVerification(user.email);
    advanceTime(new Date(now.getTime() + AUTH_TOKEN_TTL_MS));

    await assert.rejects(service.verifyEmail(rawToken), {
        message: 'Invalid or expired token',
    });
    assert.equal(user.emailVerified, false);
});

test('simultaneous token replay has only one successful consumer', async () => {
    const { service, user } = await makeService();
    await service.requestEmailVerification(user.email);

    const results = await Promise.allSettled([
        service.verifyEmail(rawToken),
        service.verifyEmail(rawToken),
    ]);

    assert.equal(
        results.filter((result) => result.status === 'fulfilled').length,
        1
    );
    assert.equal(
        results.filter((result) => result.status === 'rejected').length,
        1
    );
    assert.equal(user.emailVerified, true);
});
