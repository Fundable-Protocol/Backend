import type { NextFunction, Response } from "express"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { IRequest } from "../../../types/global"
import { isAdmin } from "../../../appMiddlewares/jwtAuth.api"
import AppDataSource from "../../../config/persistence/data-source"
import { sendError } from "../../../utils/apiResponse"
import logger from "../../../utils/logger"
import { DistributionEntity } from "./distribution.entity"
import { recipientCsv, sameWallet, type ExportDistribution, type ExportRunner } from "./distribution.export"

type RunnerResolver = () => ExportRunner | null
const defaultRunner: RunnerResolver = () => AppDataSource.isInitialized ? AppDataSource.createQueryRunner() : null

function canAccess(req: IRequest, owner: string): boolean {
  return Boolean(req.auth?.userId && (isAdmin(req) || sameWallet(req.auth.walletAddress, owner)))
}

function forbidden(res: Response): void {
  sendError(res, 403, { code: "FORBIDDEN", message: "Distribution owner or admin access required" })
}

export const exportDistributionCsv = (resolve: RunnerResolver = defaultRunner) =>
  async (req: IRequest, res: Response): Promise<void> => {
    if (!req.auth?.userId) {
      forbidden(res)
      return
    }

    let runner: ExportRunner | null = null
    let transaction = false
    try {
      runner = resolve()
      if (!runner) {
        sendError(res, 503, { code: "DB_NOT_READY", message: "Database not initialized" })
        return
      }
      await runner.connect()
      await runner.startTransaction("REPEATABLE READ")
      transaction = true
      await runner.query("SET TRANSACTION READ ONLY")
      const distributions: ExportDistribution[] = await runner.query(
        'SELECT id, user_address, token_decimals, total_recipients, chain_name, network FROM "Distribution" WHERE id = $1',
        [req.params.id],
      )
      const distribution = distributions[0]
      if (!distribution) {
        sendError(res, 404, { code: "DISTRIBUTION_NOT_FOUND", message: "Distribution not found" })
        return
      }
      if (!canAccess(req, distribution.user_address)) {
        forbidden(res)
        return
      }
      const counts: { count: string }[] = await runner.query(
        "SELECT count(*)::text AS count FROM distribution_recipient WHERE distribution_id = $1",
        [distribution.id],
      )
      if (Number(counts[0]?.count) !== distribution.total_recipients || distribution.total_recipients < 1) {
        sendError(res, 409, { code: "RECIPIENT_ROSTER_INCOMPLETE", message: "Recipient roster is not available or complete" })
        return
      }

      if (res.destroyed) return
      res.setHeader("Content-Type", "text/csv; charset=utf-8")
      res.setHeader("Content-Disposition", 'attachment; filename="distribution.csv"')
      res.setHeader("Cache-Control", "private, no-store")
      await pipeline(Readable.from(recipientCsv(runner, distribution), { highWaterMark: 1 }), res)
    } catch (error) {
      logger.error(`Error exporting distribution: ${error instanceof Error ? error.message : String(error)}`)
      if (res.destroyed) return
      if (res.headersSent) {
        res.destroy()
      } else {
        sendError(res, 500, { code: "INTERNAL_ERROR", message: "Internal server error" })
      }
    } finally {
      if (runner) {
        try {
          if (transaction) await runner.rollbackTransaction()
        } finally {
          await runner.release()
        }
      }
    }
  }

/**
 * The legacy PATCH route could otherwise let anyone overwrite userAddress and
 * then impersonate the owner of this export. Guard the existing mutation too.
 */
export const requireDistributionOwnerForUpdate = () =>
  async (req: IRequest, res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth?.userId) {
      forbidden(res)
      return
    }
    if (!AppDataSource.isInitialized) {
      sendError(res, 503, { code: "DB_NOT_READY", message: "Database not initialized" })
      return
    }
    const distribution = await AppDataSource.getRepository(DistributionEntity).findOne({
      where: { id: req.params.id },
      select: { id: true, userAddress: true },
    })
    if (!distribution) {
      sendError(res, 404, { code: "DISTRIBUTION_NOT_FOUND", message: "Distribution not found" })
      return
    }
    if (!canAccess(req, distribution.userAddress) ||
        (!isAdmin(req) && req.body.userAddress !== undefined && !sameWallet(req.body.userAddress, distribution.userAddress))) {
      forbidden(res)
      return
    }
    next()
  }
