import type { Request, Response } from 'express';
import type { ZodSchema } from 'zod';

import AppDataSource from '../../../config/persistence/data-source';
import { sendError, sendSuccess } from '../../../utils/apiResponse';
import logger from '../../../utils/logger';
import UserEntity from '../user/user.entity';
import WalletEntity from '../wallet/wallet.entity';
import { AuthError, AuthService } from './auth.service';
import AuthNonceEntity from './authNonce.entity';
import { TypeOrmWalletNonceStore } from './authNonce.store';
import {
    loginSchema,
    registerSchema,
    walletNonceSchema,
    walletVerifySchema,
} from './auth.validation';
import { defaultWalletSignatureVerifier } from './walletVerifier';

export type AuthServiceResolver = () => AuthService;

class DatabaseNotReadyError extends Error {}

export const defaultAuthServiceResolver: AuthServiceResolver = () => {
    if (!AppDataSource.isInitialized) throw new DatabaseNotReadyError();

    return new AuthService(
        AppDataSource.getRepository(UserEntity),
        AppDataSource.getRepository(WalletEntity),
        new TypeOrmWalletNonceStore(
            AppDataSource.getRepository(AuthNonceEntity)
        ),
        defaultWalletSignatureVerifier
    );
};

const parse = <T>(schema: ZodSchema<T>, body: unknown, res: Response) => {
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;

    const issue = parsed.error.issues[0];
    sendError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: issue
            ? `${issue.path.join('.')} ${issue.message}`.trim()
            : 'Invalid request',
        details: { issues: parsed.error.issues },
    });
    return null;
};

const handleError = (res: Response, error: unknown, context: string) => {
    if (error instanceof AuthError) {
        return sendError(res, error.status, {
            code: error.code,
            message: error.message,
        });
    }
    if (error instanceof DatabaseNotReadyError) {
        return sendError(res, 503, {
            code: 'DB_NOT_READY',
            message: 'Database not initialized',
        });
    }

    logger.error(
        `${context}: ${error instanceof Error ? error.message : String(error)}`
    );
    return sendError(res, 500, {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
    });
};

export const register =
    (resolve: AuthServiceResolver = defaultAuthServiceResolver) =>
    async (req: Request, res: Response) => {
        const input = parse(registerSchema, req.body, res);
        if (!input) return;
        try {
            return sendSuccess(res, await resolve().register(input), 201);
        } catch (error) {
            return handleError(res, error, 'Error in register');
        }
    };

export const login =
    (resolve: AuthServiceResolver = defaultAuthServiceResolver) =>
    async (req: Request, res: Response) => {
        const input = parse(loginSchema, req.body, res);
        if (!input) return;
        try {
            return sendSuccess(res, await resolve().login(input));
        } catch (error) {
            return handleError(res, error, 'Error in login');
        }
    };

export const walletNonce =
    (resolve: AuthServiceResolver = defaultAuthServiceResolver) =>
    async (req: Request, res: Response) => {
        const input = parse(walletNonceSchema, req.body, res);
        if (!input) return;
        try {
            const challenge = await resolve().createWalletChallenge(
                input.address
            );
            return sendSuccess(res, {
                nonce: challenge.nonce,
                message: challenge.message,
                expires_at: challenge.expiresAt.toISOString(),
                ...(challenge.typedData
                    ? { typed_data: challenge.typedData }
                    : {}),
            });
        } catch (error) {
            return handleError(res, error, 'Error in walletNonce');
        }
    };

export const walletVerify =
    (resolve: AuthServiceResolver = defaultAuthServiceResolver) =>
    async (req: Request, res: Response) => {
        const input = parse(walletVerifySchema, req.body, res);
        if (!input) return;
        try {
            return sendSuccess(res, await resolve().verifyWallet(input));
        } catch (error) {
            return handleError(res, error, 'Error in walletVerify');
        }
    };
