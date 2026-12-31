import type { Response } from "express"
import { ZodError } from "zod"

import type { IRequest } from "../../../types/global"
import { sendError, sendSuccess } from "../../../utils/apiResponse"
import {
    feeConfigSchema,
    feeConfigUpdateSchema,
    feeConfigQuerySchema,
} from "./feeConfig.validation"
import AppDataSource from "../../../config/persistence/data-source"
import FeeConfigEntity from "./feeConfig.entity"
import type { AuditLogEntity } from "../audit/auditLog.entity"
import { FeeConfigService } from "./feeConfig.service"
import logger from "../../../utils/logger"
import { Decimal } from "decimal.js"

const mapFeeConfigError = (error: unknown) => {
    const code =
        typeof (error as any)?.code === "string"
            ? (error as any).code
            : "INTERNAL_ERROR"

    switch (code) {
        case "DUPLICATE_FEE_CONFIG":
            return {
                status: 409,
                code,
                message: "A fee config with this network and chainId already exists",
            };
        case "FEE_CONFIG_NOT_FOUND":
            return { status: 404, code, message: "Fee config not found" };
        default:
            return {
                status: 500,
                code,
                message:
                    error instanceof Error
                        ? error.message
                        : "Internal server error",
            };
    }
}

export const listFeeConfigs = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const parsed = feeConfigQuerySchema.parse(req.query)

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: "DB_NOT_READY",
                message: "Database not initialized",
            });
        }

        const service = new FeeConfigService(
            AppDataSource.getRepository(FeeConfigEntity)
        )

        const results = await service.findAll({
            network: parsed.network,
            chainId: parsed.chainId,
            chainName: parsed.chainName,
        })

        return sendSuccess(res, results)
    } catch (error) {
        if (error instanceof ZodError) {
            const issue = error.issues?.[0]
            return sendError(res, 400, {
                code: "VALIDATION_ERROR",
                message: issue
                    ? `${issue.path.join('.')} ${issue.message}`
                    : "Invalid request",
                details: { issues: error.issues },
            })
        }

        const mapped = mapFeeConfigError(error)
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                code: mapped.code,
                message: mapped.message,
            })
        )
        return sendError(res, mapped.status, {
            code: mapped.code,
            message: mapped.message,
        })
    }
}

export const createFeeConfig = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    if (!req.auth?.userId) {
        return sendError(res, 401, {
            code: "AUTH_REQUIRED",
            message: "Authentication required",
        })
    }

    try {
        const parsed = feeConfigSchema.parse(req.body)

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: "DB_NOT_READY",
                message: "Database not initialized",
            })
        }

        const service = new FeeConfigService(
            AppDataSource.getRepository(FeeConfigEntity)
        )

        const saved = await service.create(
            parsed.chainName,
            parsed.network,
            parsed.chainId,
            parsed.amount
        )

        return sendSuccess(
            res,
            {
                id: saved.id,
                chainName: saved.chainName,
                network: saved.network,
                chainId: saved.chainId,
                amount: saved.amount,
                createdAt: saved.createdAt,
                updatedAt: saved.updatedAt,
            },
            201
        )
    } catch (error) {
        if (error instanceof ZodError) {
            const issue = error.issues?.[0]
            return sendError(res, 400, {
                code: "VALIDATION_ERROR",
                message: issue
                    ? `${issue.path.join('.')} ${issue.message}`
                    : "Invalid request",
                details: { issues: error.issues },
            })
        }

        const mapped = mapFeeConfigError(error)
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                code: mapped.code,
                message: mapped.message,
            })
        )
        return sendError(res, mapped.status, {
            code: mapped.code,
            message: mapped.message,
        })
    }
}

export const updateFeeConfig = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    if (!req.auth?.userId) {
        return sendError(res, 401, {
            code: "AUTH_REQUIRED",
            message: "Authentication required",
        })
    }

    try {
        const { id } = req.params

        const parsed = feeConfigUpdateSchema.parse(req.body)

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: "DB_NOT_READY",
                message: "Database not initialized",
            })
        }

        const service = new FeeConfigService(
            AppDataSource.getRepository(FeeConfigEntity)
        )

        const updated = await service.update(
            id,
            parsed.chainName ?? undefined,
            parsed.network ?? undefined,
            parsed.chainId ?? undefined,
            parsed.amount ?? undefined
        )

        return sendSuccess(res, {
            id: updated.id,
            chainName: updated.chainName,
            network: updated.network,
            chainId: updated.chainId,
            amount: updated.amount,
            updatedAt: updated.updatedAt,
        })
    } catch (error) {
        if (error instanceof ZodError) {
            const issue = error.issues?.[0]
            return sendError(res, 400, {
                code: "VALIDATION_ERROR",
                message: issue
                    ? `${issue.path.join('.')} ${issue.message}`
                    : "Invalid request",
                details: { issues: error.issues },
            })
        }

        const mapped = mapFeeConfigError(error)
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                code: mapped.code,
                message: mapped.message,
            })
        )
        return sendError(res, mapped.status, {
            code: mapped.code,
            message: mapped.message,
        })
    }
}

export const deleteFeeConfig = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    if (!req.auth?.userId) {
        return sendError(res, 401, {
            code: "AUTH_REQUIRED",
            message: "Authentication required",
        })
    }

    try {
        const { id } = req.params

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: "DB_NOT_READY",
                message: "Database not initialized",
            })
        }

        const service = new FeeConfigService(
            AppDataSource.getRepository(FeeConfigEntity)
        )

        await service.delete(id)

        return sendSuccess(res, { message: "Fee config deleted successfully" })
    } catch (error) {
        const mapped = mapFeeConfigError(error)
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                code: mapped.code,
                message: mapped.message,
            })
        )
        return sendError(res, mapped.status, {
            code: mapped.code,
            message: mapped.message,
        })
    }
}