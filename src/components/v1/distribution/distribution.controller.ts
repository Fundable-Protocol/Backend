import type { Request, Response } from "express"
import type { IRequest } from "../../../types/global"
import { Decimal } from "decimal.js"
import { parseDistributionRecipientsCsv } from "./distribution-csv"
import AppDataSource from "../../../config/persistence/data-source"
import { sendError, sendSuccess } from "../../../utils/apiResponse"
import logger from "../../../utils/logger"
import { DistributionEntity } from "./distribution.entity"
import { DistributionNotFoundError, DistributionService } from "./distribution.service"
import type { CreateDistributionDto, UpdateDistributionDto } from "./distribution.dto"

/**
 * Raised when the data source has not finished initializing. Carries a stable
 * `code` so it maps to a predictable 503 payload instead of a generic 500.
 */
export class DatabaseNotReadyError extends Error {
  public readonly code = "DB_NOT_READY"
  constructor() {
    super("Database not initialized")
    this.name = "DatabaseNotReadyError"
  }
}

export type DistributionServiceResolver = () => DistributionService

/**
 * Default resolver used by the routes. Tests inject their own resolver so the
 * controller logic can be exercised without a live database connection.
 */
export const defaultDistributionServiceResolver: DistributionServiceResolver = () => {
  if (!AppDataSource.isInitialized) {
    throw new DatabaseNotReadyError()
  }

  return new DistributionService(AppDataSource.getRepository(DistributionEntity))
}

const handleControllerError = (res: Response, error: unknown, context: string): void => {
  if (error instanceof DatabaseNotReadyError) {
    sendError(res, 503, {
      code: "DB_NOT_READY",
      message: "Database not initialized",
    })
    return
  }

  const code = (error as { code?: unknown })?.code
  if (error instanceof DistributionNotFoundError || code === "DISTRIBUTION_NOT_FOUND") {
    sendError(res, 404, {
      code: "DISTRIBUTION_NOT_FOUND",
      message: error instanceof Error ? error.message : "Distribution not found",
    })
    return
  }

  logger.error(`${context}: ${error instanceof Error ? error.message : String(error)}`)
  sendError(res, 500, {
    code: "INTERNAL_ERROR",
    message: "Internal server error",
  })
}

export const createDistribution =
  (resolve: DistributionServiceResolver = defaultDistributionServiceResolver) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const service = resolve()
      const distribution = await service.createDistribution(req.body as CreateDistributionDto)
      sendSuccess(res, distribution, 201)
    } catch (error) {
      handleControllerError(res, error, "Error in createDistribution")
    }
  }

export const updateDistribution =
  (resolve: DistributionServiceResolver = defaultDistributionServiceResolver) =>
  async (req: Request, res: Response): Promise<void> => {
    try {
      const service = resolve()
      const { id } = req.params as { id: string }
      const id = req.params.id ?? ""
      const distribution = await service.updateDistribution(id, req.body as UpdateDistributionDto)
      sendSuccess(res, distribution)
    } catch (error) {
      handleControllerError(res, error, "Error in updateDistribution")
    }
  }

export const listDistributions =
  (resolve: DistributionServiceResolver = defaultDistributionServiceResolver) =>
  async (_req: Request, res: Response): Promise<void> => {
    try {
      const service = resolve()
      const distributions = await service.listDistributions()
      sendSuccess(res, distributions)
    } catch (error) {
      handleControllerError(res, error, "Error in listDistributions")
    }
  }

export const importDistributionRecipients =
  (resolve: DistributionServiceResolver = defaultDistributionServiceResolver) =>
  async (req: IRequest, res: Response): Promise<void> => {
    try {
      const service = resolve()
      const id = (req.params as { id: string }).id
      const distribution = await service.getDistributionForImport(id)
      const ownerAddress = req.auth?.walletAddress
      if (!ownerAddress || ownerAddress.toLowerCase() !== distribution.userAddress.toLowerCase()) {
        sendError(res, 403, { code: "FORBIDDEN", message: "Only the distribution owner can import recipients" }); return
      }
      if (typeof req.body !== "string") { sendError(res, 400, { code: "INVALID_CSV", message: "Request body must be text/csv" }); return }
      const parsed = parseDistributionRecipientsCsv(req.body, distribution.tokenDecimals)
      if (parsed.errors.length) { sendError(res, 422, { code: "CSV_VALIDATION_FAILED", message: "CSV contains invalid rows", details: { errors: parsed.errors } }); return }
      if (parsed.recipients.length !== distribution.totalRecipients) { sendError(res, 422, { code: "RECIPIENT_COUNT_MISMATCH", message: "CSV row count must match totalRecipients", details: { expected: distribution.totalRecipients, actual: parsed.recipients.length } }); return }
      const total = parsed.recipients.reduce((sum, recipient) => sum.plus(recipient.amount), new Decimal(0))
      if (!total.eq(distribution.totalAmount)) { sendError(res, 422, { code: "TOTAL_AMOUNT_MISMATCH", message: "CSV amount total must match totalAmount", details: { expected: distribution.totalAmount, actual: total.toString() } }); return }
      sendSuccess(res, await service.storeImportedRecipients(id, parsed.recipients))
    } catch (error) { handleControllerError(res, error, "Error importing distribution recipients") }
  }
