import type { Response } from 'express';

import AppDataSource from '../../../config/persistence/data-source';
import type { IRequest } from '../../../types/global';
import { sendError, sendSuccess } from '../../../utils/apiResponse';
import logger from '../../../utils/logger';
import AuditLogEntity from './auditLog.entity';
import { AuditLogService } from './auditLog.service';
import { listAuditLogsQuerySchema } from './auditLog.validation';

export const listAuditLogs = async (req: IRequest, res: Response) => {
    const query = listAuditLogsQuerySchema.safeParse(req.query);
    if (!query.success) {
        const issue = query.error.issues[0];
        return sendError(res, 400, {
            code: 'VALIDATION_ERROR',
            message: issue
                ? `${issue.path.join('.')} ${issue.message}`.trim()
                : 'Invalid request',
            details: { issues: query.error.issues },
        });
    }

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 503, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const result = await new AuditLogService(
            AppDataSource.getRepository(AuditLogEntity)
        ).query(query.data);

        return sendSuccess(res, {
            data: result.items.map((log) => ({
                audit_id: log.auditId,
                user_id: log.userId,
                action: log.action,
                entity: log.entity,
                entity_id: log.entityId,
                details: log.details,
                created_at: log.createdAt.toISOString(),
            })),
            meta: {
                page: result.page,
                limit: result.limit,
                totalRows: result.total,
                totalPages: result.totalPages,
            },
        });
    } catch (error) {
        logger.error(
            `Error in listAuditLogs: ${error instanceof Error ? error.message : String(error)}`
        );
        return sendError(res, 500, {
            code: 'INTERNAL_ERROR',
            message: 'Internal server error',
        });
    }
};
