import { Router } from 'express';
import { requireJwtAuthApi } from '../../../appMiddlewares/jwtAuth.api';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import {
  createDistributionSchema,
  updateDistributionSchema,
  updateDistributionParamsSchema,
} from './distribution.validation';
import {
  createDistribution,
  updateDistribution,
  listDistributions,
} from './distribution.controller';
import { requireDistributionOwnerForUpdate } from './distribution.export.controller';

const router = Router();

router.get('/', listDistributions());

router.post(
  '/',
  requireJwtAuthApi,
  policyMiddleware(createDistributionSchema),
  createDistribution()
);

router.patch(
  '/:id',
  requireJwtAuthApi,
  policyMiddleware(updateDistributionParamsSchema, 'params'),
  policyMiddleware(updateDistributionSchema),
  requireDistributionOwnerForUpdate(),
  updateDistribution()
);

export default router;
export { router as distributionRoutes };
