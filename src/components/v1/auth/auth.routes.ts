import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { sendError } from '../../../utils/apiResponse';
import {
    defaultAuthServiceResolver,
    login,
    register,
    walletNonce,
    walletVerify,
    type AuthServiceResolver,
} from './auth.controller';

const WINDOW_MS = 15 * 60 * 1000;

const createLimiter = (limit: number, message: string) =>
    rateLimit({
        windowMs: WINDOW_MS,
        limit,
        standardHeaders: 'draft-6',
        legacyHeaders: false,
        handler: (_req, res) =>
            sendError(res, 429, {
                code: 'RATE_LIMITED',
                message,
                details: { limit, windowSeconds: WINDOW_MS / 1000 },
            }),
    });

export type AuthRouterOptions = {
    resolve?: AuthServiceResolver;
    /** Overrides the per-IP request limits; used by tests. */
    limits?: { credentials?: number; challenge?: number };
};

/**
 * Credential endpoints (register/login) are the brute-force target and get the
 * strictest limit; the wallet challenge endpoints get a looser one because a
 * legitimate sign-in needs two calls.
 */
export const createAuthRouter = (options: AuthRouterOptions = {}) => {
    const resolve = options.resolve ?? defaultAuthServiceResolver;
    const router = Router();

    const credentialsLimiter = createLimiter(
        options.limits?.credentials ?? 10,
        'Too many authentication attempts. Try again later.'
    );
    const challengeLimiter = createLimiter(
        options.limits?.challenge ?? 20,
        'Too many wallet authentication attempts. Try again later.'
    );

    router.post('/register', credentialsLimiter, register(resolve));
    router.post('/login', credentialsLimiter, login(resolve));
    router.post('/wallet-nonce', challengeLimiter, walletNonce(resolve));
    router.post('/wallet-verify', challengeLimiter, walletVerify(resolve));

    return router;
};

export default createAuthRouter();
