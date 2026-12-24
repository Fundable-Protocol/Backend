import { Router, type Request, type Response, type NextFunction } from 'express';
import { requireJwtAuthApi } from '../../../appMiddlewares/jwtAuth.api';
import AppDataSource from '../../../config/persistence/data-source';
import { DistributionEntity } from './distribution.entity';
import {
    createDistribution,
    listDistributions,
    updateDistribution,
} from './distribution.controller';

const router = Router();
const ADMIN_ROLES = ['admin', 'superadmin', 'super_admin'];

function isAdminCaller(req: Request): boolean {
    const user: any = (req as any).user || (req as any).auth || {};
    const roles: string[] = [];

    if (Array.isArray(user.roles)) roles.push(...user.roles);
    if (typeof user.role === 'string') roles.push(user.role);
    if (Array.isArray(user.permissions)) roles.push(...user.permissions);

    return roles.some((role) => ADMIN_ROLES.includes(String(role).toLowerCase()));
}

function getCallerIdentity(req: Request): { walletAddress?: string; userId?: string } {
    const user: any = (req as any).user || (req as any).auth || {};
    const walletAddress =
        user.walletAddress ||
        user.wallet_address ||
        user.address ||
        (req as any).walletAddress;
    const userId = user.userId || user.id || user.sub;

    return {
        walletAddress: walletAddress ? String(walletAddress) : undefined,
        userId: userId ? String(userId) : undefined,
    };
}

async function requireDistributionOwnership(
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> {
    try {
        const id = req.params.id;
        if (!id) {
            res.status(400).json({ error: 'Distribution id is required' });
            return;
        }

        if (isAdminCaller(req)) {
            next();
            return;
        }

        if (!AppDataSource.isInitialized) {
            res.status(503).json({ error: 'Database not initialized' });
            return;
        }

        const distribution = await AppDataSource
            .getRepository(DistributionEntity)
            .findOne({ where: { id } });

        if (!distribution) {
            res.status(404).json({ error: 'Distribution not found' });
            return;
        }

        const { walletAddress, userId } = getCallerIdentity(req);
        const ownerWallet = distribution.userAddress;
        const ownerUserId = (distribution as any).userId;

        const walletMatches =
            !!walletAddress &&
            !!ownerWallet &&
            walletAddress.toLowerCase() === ownerWallet.toLowerCase();
        const userMatches = !!userId && !!ownerUserId && userId === String(ownerUserId);

        if (!walletMatches && !userMatches) {
            res.status(403).json({ error: 'Forbidden' });
            return;
        }

        next();
    } catch (error) {
        next(error);
    }
}

router.get('/', listDistributions());
router.post('/', requireJwtAuthApi, createDistribution());
router.patch('/:id', requireJwtAuthApi, requireDistributionOwnership, updateDistribution());
import EnhancedRouter from '../../../utils/enhancedRouter';
import { requireJwtAuthApi } from '../../../appMiddlewares/jwtAuth.api';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import { distributionWriteRateLimiter } from '../../../appMiddlewares/security.middleware';
import {
    createDistributionSchema,
    updateDistributionParamsSchema,
    updateDistributionSchema,
} from './distribution.validation';
import {
    createDistribution,
    updateDistribution,
    listDistributions,
} from './distribution.controller';

const distributionRouter = new EnhancedRouter();

distributionRouter.get('/', listDistributions());
distributionRouter.post(
    '/',
    requireJwtAuthApi,
    distributionWriteRateLimiter,
    policyMiddleware(createDistributionSchema),
    createDistribution()
);
distributionRouter.patch(
    '/:id',
    requireJwtAuthApi,
    distributionWriteRateLimiter,
    policyMiddleware(updateDistributionParamsSchema, 'params'),
    policyMiddleware(updateDistributionSchema),
    updateDistribution()
);

const router = distributionRouter.getRouter();
export default router;
export { router as distributionRoutes };
