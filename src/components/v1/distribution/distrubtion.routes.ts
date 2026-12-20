import express from "express"
import EnhancedRouter from "../../../utils/enhancedRouter"
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api"
import policyMiddleware from "../../../appMiddlewares/policy.middleware"
import {
  createDistributionSchema,
  updateDistributionSchema,
  updateDistributionParamsSchema,
} from "./distribution.validation"
import {
  createDistribution,
  updateDistribution,
  listDistributions,
  importDistributionRecipients,
} from "./distribution.controller"

const distributionRouter = new EnhancedRouter()

distributionRouter.get("/", listDistributions())
distributionRouter.post("/:id/recipients/import", requireJwtAuthApi, express.text({ type: "text/csv", limit: process.env.DISTRIBUTION_IMPORT_MAX_BYTES ?? "1mb" }), importDistributionRecipients())
distributionRouter.post("/", policyMiddleware(createDistributionSchema), createDistribution())
distributionRouter.patch(
  "/:id",
  policyMiddleware(updateDistributionParamsSchema, "params"),
  policyMiddleware(updateDistributionSchema),
  updateDistribution(),
)

export default distributionRouter.getRouter()
