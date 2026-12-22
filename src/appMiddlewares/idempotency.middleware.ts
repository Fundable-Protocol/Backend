import { createHash, randomUUID } from 'crypto';
import type { NextFunction, Response } from 'express';

import type { IRequest } from '../types/global';
import { sendError } from '../utils/apiResponse';

export interface IdempotencyRecordData {
    id: string;
    key: string;
    userId: string;
    method: string;
    path: string;
    requestHash: string;
    statusCode: number | null;
    responseBody: unknown;
    expiresAt: Date;
}

export interface IdempotencyStore {
    find(scope: Pick<IdempotencyRecordData, 'key' | 'userId' | 'method' | 'path'>): Promise<IdempotencyRecordData | null>;
    create(record: IdempotencyRecordData): Promise<void>;
    complete(id: string, statusCode: number, responseBody: unknown): Promise<void>;
    remove(id: string): Promise<void>;
}

export interface IdempotencyOptions {
    store?: IdempotencyStore;
    ttlMs?: number;
    now?: () => Date;
}

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_KEY_LENGTH = 255;

const stableStringify = (value: unknown): string => {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value) ?? 'null';
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries
        .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
        .join(',')}}`;
};

export const hashRequestBody = (body: unknown): string =>
    createHash('sha256').update(stableStringify(body ?? null)).digest('hex');

const defaultStore = (): IdempotencyStore => {
    const repository = async () => {
        const [{ default: AppDataSource }, { IdempotencyRecord }] =
            await Promise.all([
                import('../config/persistence/data-source'),
                import('../components/v1/idempotency/idempotencyRecord.entity'),
            ]);
        if (!AppDataSource.isInitialized) {
            throw new Error('Database is not initialized');
        }
        return AppDataSource.getRepository(IdempotencyRecord);
    };
    return {
        async find(scope) {
            const repo = await repository();
            return (await repo.findOne({ where: scope })) as IdempotencyRecordData | null;
        },
        async create(record) {
            const repo = await repository();
            await repo.save(repo.create(record));
        },
        async complete(id, statusCode, responseBody) {
            const repo = await repository();
            await repo.update({ id }, { statusCode, responseBody: responseBody as never });
        },
        async remove(id) {
            const repo = await repository();
            await repo.delete({ id });
        },
    };
};

export const createIdempotencyMiddleware = (options: IdempotencyOptions = {}) => {
    const store = options.store ?? defaultStore();
    const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    const now = options.now ?? (() => new Date());

    return async (req: IRequest, res: Response, next: NextFunction) => {
        if (req.method !== 'POST') return next();

        const rawKey = req.headers['idempotency-key'];
        const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
        if (!key) return next();
        if (key.length > MAX_KEY_LENGTH) {
            return sendError(res, 400, {
                code: 'IDEMPOTENCY_KEY_TOO_LONG',
                message: `Idempotency-Key must be at most ${MAX_KEY_LENGTH} characters`,
            });
        }

        const scope = {
            key,
            userId: req.auth?.userId ?? 'anonymous',
            method: req.method,
            path: (req.originalUrl || req.path || '').split('?')[0] ?? '',
        };
        const requestHash = hashRequestBody(req.body);

        const replayOrConflict = (record: IdempotencyRecordData): boolean => {
            if (record.requestHash !== requestHash) {
                sendError(res, 409, {
                    code: 'IDEMPOTENCY_KEY_CONFLICT',
                    message: 'Idempotency-Key was already used with a different request body',
                });
                return true;
            }
            if (record.statusCode === null) {
                sendError(res, 409, {
                    code: 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
                    message: 'A request with this Idempotency-Key is still in progress',
                });
                return true;
            }
            res.setHeader?.('Idempotency-Replayed', 'true');
            res.status(record.statusCode).json(record.responseBody);
            return true;
        };

        try {
            let existing = await store.find(scope);
            if (existing && new Date(existing.expiresAt).getTime() <= now().getTime()) {
                await store.remove(existing.id);
                existing = null;
            }
            if (existing) {
                replayOrConflict(existing);
                return;
            }

            const record: IdempotencyRecordData = {
                id: randomUUID(),
                ...scope,
                requestHash,
                statusCode: null,
                responseBody: null,
                expiresAt: new Date(now().getTime() + ttlMs),
            };
            try {
                await store.create(record);
            } catch (error) {
                // Unique-index race: another request claimed this key first.
                const raced = await store.find(scope);
                if (raced && new Date(raced.expiresAt).getTime() > now().getTime()) {
                    replayOrConflict(raced);
                    return;
                }
                throw error;
            }

            const originalJson = res.json.bind(res);
            let captured = false;
            res.json = ((body: unknown) => {
                if (!captured) {
                    captured = true;
                    const statusCode = res.statusCode || 200;
                    const persist =
                        statusCode >= 500
                            ? store.remove(record.id)
                            : store.complete(record.id, statusCode, body);
                    // Persist before sending so an immediate retry replays
                    // instead of re-executing; never block the response on
                    // a persistence failure.
                    void persist
                        .catch(() => undefined)
                        .then(() => originalJson(body));
                    return res;
                }
                return originalJson(body);
            }) as Response['json'];

            return next();
        } catch (error) {
            return next(error);
        }
    };
};

export const idempotencyMiddleware = createIdempotencyMiddleware();
export default idempotencyMiddleware;
