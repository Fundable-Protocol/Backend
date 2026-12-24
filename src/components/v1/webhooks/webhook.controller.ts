import type { Response } from "express"
import type { IRequest } from "../../../types/global"
import AppDataSource from "../../../config/persistence/data-source"
import { sendError, sendSuccess } from "../../../utils/apiResponse"
import { WebhookDeliveryEntity, WebhookSubscriptionEntity } from "./webhook.entity"
import { WebhookNotFoundError, WebhookService, WebhookValidationError } from "../../../services/webhook.service"

export const getWebhookService = (): WebhookService => {
  if (!AppDataSource.isInitialized) throw new Error("Database not initialized")
  return new WebhookService(
    AppDataSource.getRepository(WebhookSubscriptionEntity),
    AppDataSource.getRepository(WebhookDeliveryEntity),
  )
}

const handle = (res: Response, error: unknown): void => {
  if (error instanceof WebhookNotFoundError) return void sendError(res, 404, { code: error.code, message: error.message })
  if (error instanceof WebhookValidationError) return void sendError(res, 400, { code: error.code, message: error.message })
  sendError(res, 500, { code: "INTERNAL_ERROR", message: "Internal server error" })
}

export const createWebhook = async (req: IRequest, res: Response): Promise<void> => {
  try { sendSuccess(res, await getWebhookService().createSubscription(req.auth!.userId, req.body), 201) }
  catch (error) { handle(res, error) }
}
export const listWebhooks = async (req: IRequest, res: Response): Promise<void> => {
  try { sendSuccess(res, await getWebhookService().listSubscriptions(req.auth!.userId)) }
  catch (error) { handle(res, error) }
}
export const getWebhook = async (req: IRequest, res: Response): Promise<void> => {
  try { sendSuccess(res, await getWebhookService().getSubscription(req.auth!.userId, req.params.id as string)) }
  catch (error) { handle(res, error) }
}
export const updateWebhook = async (req: IRequest, res: Response): Promise<void> => {
  try { sendSuccess(res, await getWebhookService().updateSubscription(req.auth!.userId, req.params.id as string, req.body)) }
  catch (error) { handle(res, error) }
}
export const deleteWebhook = async (req: IRequest, res: Response): Promise<void> => {
  try { await getWebhookService().deleteSubscription(req.auth!.userId, req.params.id as string); sendSuccess(res, { deleted: true }) }
  catch (error) { handle(res, error) }
}
