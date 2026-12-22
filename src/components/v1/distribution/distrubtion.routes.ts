import EnhancedRouter from "../../../utils/enhancedRouter"
import policyMiddleware from "../../../appMiddlewares/policy.middleware"
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api"
import { requireDistributionOwnerForUpdate } from "./distribution.export.controller"
import {
  createDistributionSchema,
  updateDistributionSchema,
  updateDistributionParamsSchema,
} from "./distribution.validation"
import {
  createDistribution,
  updateDistribution,
  listDistributions,
} from "./distribution.controller"

const distributionRouter = new EnhancedRouter()

distributionRouter.get("/", listDistributions())
distributionRouter.post("/", policyMiddleware(createDistributionSchema), createDistribution())
distributionRouter.patch(
  "/:id",
  requireJwtAuthApi,
  policyMiddleware(updateDistributionParamsSchema, "params"),
  policyMiddleware(updateDistributionSchema),
  requireDistributionOwnerForUpdate(),
  updateDistribution(),
)

export default distributionRouter.getRouter()
