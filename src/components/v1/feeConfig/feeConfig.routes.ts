import EnhancedRouter from "../../../utils/enhancedRouter"
import policyMiddleware from "../../../appMiddlewares/policy.middleware"
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api"
{
    listFeeConfigs,
    createFeeConfig,
    updateFeeConfig,
    deleteFeeConfig,
} from "./feeConfig.controller"

import {
    feeConfigSchema,
    feeConfigUpdateSchema,
    feeConfigQuerySchema,
} from "./feeConfig.validation"

const feeConfigRouter = new EnhancedRouter()

// Public GET route - filterable by network, chainId, chainName
feeConfigRouter.get(
    "/",
    policyMiddleware(feeConfigQuerySchema, "query"),
    listFeeConfigs
)

// Admin routes - require authentication and authorization
feeConfigRouter.post(
    "/",
    requireJwtAuthApi,
    policyMiddleware(feeConfigSchema),
    createFeeConfig
)

feeConfigRouter.patch(
    "/:id",
    requireJwtAuthApi,
    policyMiddleware(feeConfigUpdateSchema),
    updateFeeConfig
)

feeConfigRouter.delete(
    "/:id",
    requireJwtAuthApi,
    deleteFeeConfig
)

export default feeConfigRouter.getRouter()