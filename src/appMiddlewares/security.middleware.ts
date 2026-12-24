import type { CorsOptions } from 'cors';
import type { Request, Response } from 'express';
import expressRateLimiter from 'express-rate-limit';

import type { IRequest } from '../types/global';
import { sendError } from '../utils/apiResponse';
import { AppError } from '../utils/errorHandler';

export interface CorsConfigOptions {
    allowedOrigins: string[];
    allowAllInDev?: boolean;
}

export function createCorsOptions({
    allowedOrigins,
    allowAllInDev = false,
}: CorsConfigOptions): CorsOptions {
    const normalizedAllowed = new Set(
        allowedOrigins.map((origin) => origin.trim().replace(/\/+$/, ''))
    );

    return {
        origin(
            origin: string | undefined,
            callback: (_err: Error | null, _allow?: boolean) => void
        ) {
            if (!origin) {
                callback(null, true);
                return;
            }

            const normalizedOrigin = origin.trim().replace(/\/+$/, '');
            if (allowAllInDev || normalizedAllowed.has(normalizedOrigin)) {
                callback(null, true);
                return;
            }

            callback(
                new AppError({
                    name: 'CorsError',
                    httpCode: 403,
                    message: 'Not allowed by CORS',
                    type: 'API',
                })
            );
        },
        credentials: true,
    };
}

export interface RateLimiterOptions {
    windowMs: number;
    limit: number;
    message: string;
    keyGenerator?: (_req: Request) => string;
}

export function createRateLimiter({
    windowMs,
    limit,
    message,
    keyGenerator,
}: RateLimiterOptions) {
    const windowSeconds = Math.ceil(windowMs / 1000);

    return expressRateLimiter({
        windowMs,
        limit,
        standardHeaders: 'draft-6',
        legacyHeaders: false,
        ...(keyGenerator ? { keyGenerator } : {}),
        handler: (_req: Request, res: Response) => {
            return sendError(res, 429, {
                code: 'RATE_LIMITED',
                message,
                details: { limit, windowSeconds },
            });
        },
    });
}

const userOrIpKeyGenerator = (req: Request): string => {
    const authReq = req as IRequest;
    return authReq.auth?.userId ?? req.ip ?? 'unknown';
};

export const globalRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    message: 'Too many requests. Please try again later.',
});

export const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    message: 'Too many authentication attempts. Please try again later.',
});

export const donationWriteRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many donation submissions. Please try again later.',
    keyGenerator: userOrIpKeyGenerator,
});

export const distributionWriteRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    message: 'Too many distribution write requests. Please try again later.',
    keyGenerator: userOrIpKeyGenerator,
});
