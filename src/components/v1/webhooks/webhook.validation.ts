import { z } from "zod"
import { WEBHOOK_EVENTS } from "../../../services/webhook.service"

export const createWebhookSchema = z.object({
  url: z.string().url().max(2048),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
  secret: z.string().min(16).max(256).optional(),
  active: z.boolean().optional(),
})
export const updateWebhookSchema = createWebhookSchema.partial().refine(
  (v) => Object.keys(v).length > 0, { message: "At least one field is required" })
export const webhookParamsSchema = z.object({ id: z.string().min(1) })
