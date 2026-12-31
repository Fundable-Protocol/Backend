import EnhancedRouter from "../../../utils/enhancedRouter"
import policyMiddleware from "../../../appMiddlewares/policy.middleware"
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api"
import { createWebhook, deleteWebhook, getWebhook, listWebhooks, updateWebhook } from "./webhook.controller"
import { createWebhookSchema, updateWebhookSchema, webhookParamsSchema } from "./webhook.validation"

const router = new EnhancedRouter()
router.post("/", requireJwtAuthApi, policyMiddleware(createWebhookSchema), createWebhook)
router.get("/", requireJwtAuthApi, listWebhooks)
router.get("/:id", requireJwtAuthApi, policyMiddleware(webhookParamsSchema, "params"), getWebhook)
router.patch("/:id", requireJwtAuthApi, policyMiddleware(webhookParamsSchema, "params"), policyMiddleware(updateWebhookSchema), updateWebhook)
router.delete("/:id", requireJwtAuthApi, policyMiddleware(webhookParamsSchema, "params"), deleteWebhook)
export default router.getRouter()
