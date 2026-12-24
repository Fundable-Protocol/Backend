import express, { Router, type NextFunction, type Response } from "express"
import type { IRequest } from "../../../types/global"
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api"
import policyMiddleware from "../../../appMiddlewares/policy.middleware"
import { createDistributionSchema, updateDistributionSchema } from "./distribution.validation"
import {
  createDistribution,
  updateDistribution,
  listDistributions,
  importDistributionRecipients,
  defaultDistributionServiceResolver,
} from "./distribution.controller"

const router = Router()

const requireDistributionOwnership = async (
  req: IRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = (req.params as { id: string }).id
    const distribution = await defaultDistributionServiceResolver().getDistributionForImport(id)
    const role = String(req.auth?.claims?.role ?? req.auth?.claims?.userType ?? "").toLowerCase()
    const isAdmin = ["admin", "superadmin", "super_admin"].includes(role)
    const walletAddress = req.auth?.walletAddress

    if (!isAdmin && (!walletAddress || walletAddress.toLowerCase() !== distribution.userAddress.toLowerCase())) {
      res.status(403).json({ success: false, code: "FORBIDDEN", message: "Forbidden" })
      return
    }

    next()
  } catch (error) {
    next(error)
  }
}

router.get("/", listDistributions())

router.post(
  "/",
  requireJwtAuthApi,
  policyMiddleware(createDistributionSchema),
  createDistribution()
)

router.post(
  "/:id/recipients/import",
  requireJwtAuthApi,
  express.text({
    type: "text/csv",
    limit: process.env.DISTRIBUTION_IMPORT_MAX_BYTES ?? "1mb",
  }),
  importDistributionRecipients()
)

router.patch(
  "/:id",
  requireJwtAuthApi,
  policyMiddleware(updateDistributionSchema),
  requireDistributionOwnership,
  updateDistribution()
)

export default router
export { router as distributionRoutes }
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
