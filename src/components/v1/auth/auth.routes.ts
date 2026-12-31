import rateLimit from 'express-rate-limit';

import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import EnhancedRouter from '../../../utils/enhancedRouter';
import { sendError } from '../../../utils/apiResponse';
import {
    requestEmailVerification,
    requestPasswordReset,
    resetPassword,
    verifyEmail,
} from './auth.controller';
import {
    requestAuthEmailSchema,
    resetPasswordSchema,
    verifyEmailSchema,
} from './auth.validation';

const authRequestRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: 'draft-6',
    legacyHeaders: false,
    handler: (_req, res) =>
        sendError(res, 429, {
            code: 'RATE_LIMITED',
            message: 'Too many authentication requests. Try again later.',
        }),
});

const router = new EnhancedRouter();

router.post(
    '/forgot-password',
    authRequestRateLimiter,
    policyMiddleware(requestAuthEmailSchema),
    requestPasswordReset
);
router.post(
    '/reset-password',
    authRequestRateLimiter,
    policyMiddleware(resetPasswordSchema),
    resetPassword
);
router.post(
    '/verify-email/request',
    authRequestRateLimiter,
    policyMiddleware(requestAuthEmailSchema),
    requestEmailVerification
);
router.post(
    '/verify-email',
    authRequestRateLimiter,
    policyMiddleware(verifyEmailSchema),
    verifyEmail
);

export default router.getRouter();
