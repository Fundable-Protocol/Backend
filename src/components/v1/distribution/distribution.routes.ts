import express, { Router, type NextFunction, type Response } from "express"
import { Router, type NextFunction, type Response } from "express"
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
    const distribution = await defaultDistributionServiceResolver().getDistributionById(id)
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
import { policyMiddleware } from '../../../appMiddlewares/policy.middleware';
import { idempotencyMiddleware } from '../../../appMiddlewares/idempotency.middleware';
import { distributionPolicy } from './distribution.policy';
import { distributionController } from './distribution.controller';
import { distributionService } from './distribution.service';

const router = Router();

const ADMIN_ROLES = ['admin', 'superadmin', 'super_admin'];

function isAdminCaller(req: Request): boolean {
  const user: any = (req as any).user || (req as any).auth || {};
  const roles: string[] = [];

  if (Array.isArray(user.roles)) {
    roles.push(...user.roles);
  }
  if (typeof user.role === 'string') {
    roles.push(user.role);
  }
  if (Array.isArray(user.permissions)) {
    roles.push(...user.permissions);
  }

  return roles.some((role) =>
    ADMIN_ROLES.includes(String(role).toLowerCase())
  );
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

async function loadDistribution(id: string): Promise<any | null> {
  const service: any = distributionService as any;

  if (service && typeof service.getById === 'function') {
    return service.getById(id);
  }
  if (service && typeof service.findById === 'function') {
    return service.findById(id);
  }
  if (service && typeof service.getDistributionById === 'function') {
    return service.getDistributionById(id);
  }
  if (service && typeof service.findOne === 'function') {
    return service.findOne(id);
  }

  return null;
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

    const distribution = await loadDistribution(id);

    if (!distribution) {
      res.status(404).json({ error: 'Distribution not found' });
      return;
    }

    const { walletAddress, userId } = getCallerIdentity(req);

    const ownerWallet =
      distribution.walletAddress ||
      distribution.wallet_address ||
      distribution.ownerWalletAddress ||
      distribution.owner?.walletAddress ||
      distribution.owner?.wallet_address;

    const ownerUserId =
      distribution.userId ||
      distribution.user_id ||
      distribution.ownerUserId ||
      distribution.owner?.userId ||
      distribution.owner?.id;

    const walletMatches =
      !!walletAddress &&
      !!ownerWallet &&
      String(walletAddress).toLowerCase() === String(ownerWallet).toLowerCase();

    const userMatches =
      !!userId && !!ownerUserId && String(userId) === String(ownerUserId);

    if (!walletMatches && !userMatches) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    next();
  } catch (err) {
    next(err);
  }
}

router.get(
  '/',
  policyMiddleware(distributionPolicy.list),
  distributionController.list
);

router.post(
  '/',
  requireJwtAuthApi,
  policyMiddleware(distributionPolicy.create),
  idempotencyMiddleware,
  distributionController.create
);

router.patch(
  '/:id',
  requireJwtAuthApi,
  policyMiddleware(distributionPolicy.update),
  requireDistributionOwnership,
  distributionController.update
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

import { requireDistributionOwnerForUpdate } from './distribution.export.controller';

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
    requireDistributionOwnerForUpdate(),
    updateDistribution()
);

const router = distributionRouter.getRouter();
export default router;
export { router as distributionRoutes };
