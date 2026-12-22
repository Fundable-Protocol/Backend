import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import { sendError } from '../../../utils/apiResponse';
import { getNetworkStatus } from './network.controller';

export const createNetworkStatusRateLimiter = (
    options: { windowMs?: number; limit?: number } = {}
) => {
    const windowMs = options.windowMs ?? 15 * 60 * 1000;
    const limit = options.limit ?? 100;

    return rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-6',
        legacyHeaders: false,
        handler: (_req, res) => {
            return sendError(res, 429, {
                code: 'RATE_LIMITED',
                message: 'Too many requests. Try again later.',
                details: { limit, windowSeconds: Math.floor(windowMs / 1000) },
            });
        },
    });
};

const networkStatusRateLimiter = createNetworkStatusRateLimiter();

const router = Router();

router.get('/status', networkStatusRateLimiter, getNetworkStatus);

export default router;
