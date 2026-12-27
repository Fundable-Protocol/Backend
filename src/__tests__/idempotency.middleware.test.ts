import { describe, it } from 'node:test';
import assert from 'node:assert';
import type { NextFunction, Response } from 'express';

import {
    createIdempotencyMiddleware,
    type IdempotencyRecordData,
    type IdempotencyStore,
} from '../appMiddlewares/idempotency.middleware';
import type { IRequest } from '../types/global';

class MemoryStore implements IdempotencyStore {
    records: IdempotencyRecordData[] = [];
    async find(scope: Pick<IdempotencyRecordData, 'key' | 'userId' | 'method' | 'path'>) {
        return (
            this.records.find(
                (r) =>
                    r.key === scope.key &&
                    r.userId === scope.userId &&
                    r.method === scope.method &&
                    r.path === scope.path
            ) ?? null
        );
    }
    async create(record: IdempotencyRecordData) {
        if (await this.find(record)) throw new Error('unique violation');
        this.records.push({ ...record });
    }
    async complete(id: string, statusCode: number, responseBody: unknown) {
        const record = this.records.find((r) => r.id === id);
        if (record) {
            record.statusCode = statusCode;
            record.responseBody = responseBody;
        }
    }
    async remove(id: string) {
        this.records = this.records.filter((r) => r.id !== id);
    }
}

const mockResponse = () => {
    const res: Record<string, unknown> = { statusCode: 200, headers: {} };
    res.status = (code: number) => {
        res.statusCode = code;
        return res;
    };
    res.setHeader = (name: string, value: string) => {
        (res.headers as Record<string, string>)[name] = value;
        return res;
    };
    res.json = (body: unknown) => {
        res.body = body;
        return res;
    };
    return res as unknown as Response & { body?: unknown; headers: Record<string, string> };
};

const mockRequest = (overrides: Record<string, unknown> = {}) =>
    ({
        method: 'POST',
        path: '/donations',
        originalUrl: '/api/v1/donations',
        headers: { 'idempotency-key': 'key-1' },
        body: { amount: 10, campaignId: 'c1' },
        auth: { userId: 'user-1' },
        ...overrides,
    }) as unknown as IRequest;

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Idempotency-Key middleware', () => {
    it('passes through without a header and for non-POST', async () => {
        const store = new MemoryStore();
        const middleware = createIdempotencyMiddleware({ store });
        let calls = 0;
        const next = (() => { calls += 1; }) as NextFunction;
        await middleware(mockRequest({ headers: {} }), mockResponse(), next);
        await middleware(mockRequest({ method: 'GET' }), mockResponse(), next);
        assert.strictEqual(calls, 2);
        assert.strictEqual(store.records.length, 0);
    });

    it('replays the original status and body without re-executing', async () => {
        const store = new MemoryStore();
        const middleware = createIdempotencyMiddleware({ store });

        let executions = 0;
        const handler = (res: Response) => {
            executions += 1;
            res.status(201).json({ success: true, data: { id: 'd1' } });
        };

        const first = mockResponse();
        await middleware(mockRequest(), first, (() => handler(first)) as NextFunction);
        await flush();
        assert.strictEqual(first.statusCode, 201);

        // Same key/body, different key order in the body object.
        const second = mockResponse();
        await middleware(
            mockRequest({ body: { campaignId: 'c1', amount: 10 } }),
            second,
            (() => handler(second)) as NextFunction
        );
        await flush();
        assert.strictEqual(executions, 1);
        assert.strictEqual(second.statusCode, 201);
        assert.deepStrictEqual(second.body, { success: true, data: { id: 'd1' } });
        assert.strictEqual(second.headers['Idempotency-Replayed'], 'true');
        assert.strictEqual(store.records.length, 1);
    });

    it('returns 409 when the key is reused with a different body', async () => {
        const store = new MemoryStore();
        const middleware = createIdempotencyMiddleware({ store });
        const first = mockResponse();
        await middleware(mockRequest(), first, (() => {
            first.status(201).json({ success: true });
        }) as NextFunction);
        await flush();

        const second = mockResponse();
        let called = false;
        await middleware(
            mockRequest({ body: { amount: 99, campaignId: 'c1' } }),
            second,
            (() => { called = true; }) as NextFunction
        );
        assert.strictEqual(called, false);
        assert.strictEqual(second.statusCode, 409);
        assert.strictEqual(
            (second.body as { error: { code: string } }).error.code,
            'IDEMPOTENCY_KEY_CONFLICT'
        );
    });

    it('returns 409 while the original request is still in progress', async () => {
        const store = new MemoryStore();
        const middleware = createIdempotencyMiddleware({ store });
        await middleware(mockRequest(), mockResponse(), (() => undefined) as NextFunction);

        const second = mockResponse();
        await middleware(mockRequest(), second, (() => {
            throw new Error('must not execute');
        }) as NextFunction);
        assert.strictEqual(second.statusCode, 409);
        assert.strictEqual(
            (second.body as { error: { code: string } }).error.code,
            'IDEMPOTENCY_REQUEST_IN_PROGRESS'
        );
    });

    it('allows reuse after TTL expiration', async () => {
        const store = new MemoryStore();
        let current = new Date('2026-12-19T00:00:00Z');
        const middleware = createIdempotencyMiddleware({
            store,
            ttlMs: 60_000,
            now: () => current,
        });
        const first = mockResponse();
        await middleware(mockRequest(), first, (() => {
            first.status(201).json({ success: true, data: { id: 'd1' } });
        }) as NextFunction);
        await flush();

        current = new Date(current.getTime() + 61_000);
        const second = mockResponse();
        let executed = false;
        await middleware(
            mockRequest({ body: { amount: 20, campaignId: 'c1' } }),
            second,
            (() => {
                executed = true;
                second.status(201).json({ success: true, data: { id: 'd2' } });
            }) as NextFunction
        );
        await flush();
        assert.strictEqual(executed, true);
        assert.deepStrictEqual(second.body, { success: true, data: { id: 'd2' } });
        assert.strictEqual(store.records.length, 1);
    });

    it('scopes keys per user and path', async () => {
        const store = new MemoryStore();
        const middleware = createIdempotencyMiddleware({ store });
        const first = mockResponse();
        await middleware(mockRequest(), first, (() => {
            first.status(201).json({ success: true });
        }) as NextFunction);
        await flush();

        const other = mockResponse();
        let executed = false;
        await middleware(
            mockRequest({ auth: { userId: 'user-2' } }),
            other,
            (() => { executed = true; }) as NextFunction
        );
        assert.strictEqual(executed, true);
        assert.strictEqual(store.records.length, 2);
    });
});
