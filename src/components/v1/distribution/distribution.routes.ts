import EnhancedRouter from '../../../utils/enhancedRouter';
import { requireJwtAuthApi } from '../../../appMiddlewares/jwtAuth.api';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import { idempotencyMiddleware } from '../../../appMiddlewares/idempotency.middleware';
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

import { requireDistributionOwnerForUpdate } from './distribution.export.controller';

const distributionRouter = new EnhancedRouter();

distributionRouter.get('/', listDistributions());
distributionRouter.post(
    '/',
    requireJwtAuthApi,
    idempotencyMiddleware,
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
    requireDistributionOwnerForUpdate(),
    updateDistribution()
);

const router = distributionRouter.getRouter();
export default router;
export { router as distributionRoutes };
