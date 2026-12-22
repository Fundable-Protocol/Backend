import {
    Between,
    LessThanOrEqual,
    MoreThanOrEqual,
    type FindOptionsWhere,
    type Repository,
} from 'typeorm';

import type { IRequest } from '../../../types/global';
import type AuditLogEntity from './auditLog.entity';
import type { ListAuditLogsQuery } from './auditLog.validation';

export type AuditEntry = {
    userId: string;
    action: string;
    entity: string;
    entityId: string;
    details?: Record<string, unknown> | null;
};

/** Anything that can persist an audit entry; lets services take a test double. */
export interface AuditRecorder {
    record(entry: AuditEntry): Promise<void>;
}

export class AuditLogService implements AuditRecorder {
    constructor(private readonly repository: Repository<AuditLogEntity>) {}

    async record(entry: AuditEntry): Promise<void> {
        await this.repository.save(
            this.repository.create({
                userId: entry.userId,
                action: entry.action,
                entity: entry.entity,
                entityId: entry.entityId,
                details: entry.details ?? null,
            })
        );
    }

    /** Newest first; ties broken by audit_id so pagination is stable. */
    async query(filters: ListAuditLogsQuery) {
        const where: FindOptionsWhere<AuditLogEntity> = {};
        if (filters.userId) where.userId = filters.userId;
        if (filters.entity) where.entity = filters.entity;
        if (filters.action) where.action = filters.action;

        if (filters.from && filters.to) {
            where.createdAt = Between(filters.from, filters.to);
        } else if (filters.from) {
            where.createdAt = MoreThanOrEqual(filters.from);
        } else if (filters.to) {
            where.createdAt = LessThanOrEqual(filters.to);
        }

        const [items, total] = await this.repository.findAndCount({
            where,
            order: { createdAt: 'DESC', auditId: 'ASC' },
            skip: (filters.page - 1) * filters.limit,
            take: filters.limit,
        });

        return {
            items,
            total,
            page: filters.page,
            limit: filters.limit,
            totalPages: Math.ceil(total / filters.limit),
        };
    }
}

/**
 * Records an audit entry on behalf of the authenticated caller, using the
 * shared data source. Used by controllers that do not own a repository.
 * Does nothing when the data source is not initialised (unit tests).
 */
export const recordAudit = async (
    req: Pick<IRequest, 'auth'>,
    entry: Omit<AuditEntry, 'userId'> & { userId?: string }
): Promise<void> => {
    const [{ default: AppDataSource }, { default: AuditLog }] =
        await Promise.all([
            import('../../../config/persistence/data-source'),
            import('./auditLog.entity'),
        ]);
    if (!AppDataSource.isInitialized) return;

    await new AuditLogService(AppDataSource.getRepository(AuditLog)).record({
        ...entry,
        userId: entry.userId ?? req.auth?.userId ?? 'system',
    });
};
