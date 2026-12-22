import { z } from 'zod';

const optionalText = (max: number) =>
    z.string().trim().min(1).max(max).optional();

export const listAuditLogsQuerySchema = z
    .object({
        userId: optionalText(128),
        entity: optionalText(64),
        action: optionalText(128),
        from: z.coerce.date().optional(),
        to: z.coerce.date().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to, {
        path: ['from'],
        message: 'must not be after to',
    });

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
