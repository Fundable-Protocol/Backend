import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, NextFunction, Response } from 'express';
import { z } from 'zod';

import policyMiddleware from '../appMiddlewares/policy.middleware';
import {
    AppError,
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    UnAuthorizedError,
    errorHandler,
    errorHandlingMiddleware,
} from '../utils/errorHandler';

function createMockResponse() {
    const res: any = {
        statusCode: 200,
        body: undefined as unknown,
        locals: {} as Record<string, unknown>,
        status(code: number) {
            this.statusCode = code;
            return this;
        },
        json(payload: unknown) {
            this.body = payload;
            return this;
        },
    };
    return res;
}

function createMockRequest(overrides: Record<string, unknown> = {}) {
    return {
        method: 'GET',
        url: '/test',
        originalUrl: '/test',
        path: '/test',
        headers: {},
        params: {},
        query: {},
        body: {},
        ...overrides,
    } as unknown as Request;
}

describe('errorHandler classes', () => {
    it('AppError stores name, httpCode, type and extra', () => {
        const err = new AppError({
            name: 'CustomError',
            httpCode: 418,
            message: 'teapot',
            type: 'API',
            extra: { field: 'value' },
        });
        assert.equal(err.name, 'CustomError');
        assert.equal(err.httpCode, 418);
        assert.equal(err.message, 'teapot');
        assert.equal(err.type, 'API');
        assert.deepEqual(err.extra, { field: 'value' });
    });

    it('AppError defaults to status 500 and operational type', () => {
        const err = new AppError({ message: 'boom' });
        assert.equal(err.httpCode, 500);
        assert.equal(err.type, 'OPERATIONAL');
    });

    it('subclasses set their default status codes', () => {
        assert.equal(new BadRequestError('bad').httpCode, 400);
        assert.equal(new NotFoundError('missing').httpCode, 404);
        assert.equal(new ConflictError('dup').httpCode, 409);
        assert.equal(new UnAuthorizedError('nope').httpCode, 401);
        assert.equal(new ForbiddenError().httpCode, 403);
    });
});

describe('errorHandlingMiddleware', () => {
    it('masks ValidationError as a 500 operational error', async () => {
        const res = createMockResponse();
        const req = createMockRequest();
        const next = (() => {}) as NextFunction;
        const err = new Error('invalid input');
        err.name = 'ValidationError';

        await errorHandlingMiddleware(err, req as any, res, next);

        assert.equal(res.statusCode, 500);
        assert.equal(res.body.success, false);
    });

    it('returns 401 for JsonWebTokenError', async () => {
        const res = createMockResponse();
        const err = new Error('malformed');
        err.name = 'JsonWebTokenError';

        await errorHandlingMiddleware(err, createMockRequest() as any, res, (() => {}) as NextFunction);

        assert.equal(res.statusCode, 401);
        assert.equal(res.body.message, 'Invalid token');
    });

    it('returns 413 with standard envelope for oversized payloads', async () => {
        const res = createMockResponse();
        const err = new AppError({
            name: 'PayloadTooLargeError',
            message: 'too large',
            type: 'entity.too.large',
        });

        await errorHandlingMiddleware(
            err,
            createMockRequest() as any,
            res,
            (() => {}) as NextFunction
        );

        assert.equal(res.statusCode, 413);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, 'Request entity too large');
    });

    it('returns 500 without leaking details for unknown errors', async () => {
        const res = createMockResponse();

        await errorHandlingMiddleware(
            new Error('Secret internal error'),
            createMockRequest() as any,
            res,
            (() => {}) as NextFunction
        );

        assert.equal(res.statusCode, 500);
        assert.equal(res.body.success, false);
        assert.equal(JSON.stringify(res.body).includes('Secret internal error'), false);
    });

    it('handleErrorResponse rethrows an AppError with normalized status', () => {
        assert.throws(
            () =>
                errorHandler.handleErrorResponse(
                    Object.assign(new Error('custom'), {
                        name: 'CustomError',
                        httpCode: 422,
                        type: 'API',
                    })
                ),
            (err: unknown) =>
                err instanceof AppError && err.httpCode === 422
        );
    });
});

describe('policy.middleware', () => {
    const schema = z.object({ name: z.string().min(1) });

    it('passes validated data to req.body and calls next', () => {
        const req = createMockRequest({ body: { name: 'Ada' } }) as any;
        const res = createMockResponse() as unknown as Response;
        let called = false;
        const next: NextFunction = (err?: unknown) => {
            assert.equal(err, undefined);
            called = true;
        };

        policyMiddleware(schema)(req, res, next);

        assert.equal(called, true);
        assert.deepEqual(req.body, { name: 'Ada' });
    });

    it('returns a 400 validation envelope for invalid body', () => {
        const req = createMockRequest({ body: { name: '' } }) as any;
        const res = createMockResponse();
        let called = false;

        policyMiddleware(schema)(req, res as unknown as Response, () => {
            called = true;
        });

        assert.equal(called, false);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.success, false);
        assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    });

    it('forwards a validation error to next when res is not an express response', () => {
        const req = createMockRequest({ query: { name: '' } }) as any;
        let received: unknown;

        policyMiddleware(schema, 'query')(req, {} as Response, (err?: unknown) => {
            received = err;
        });

        assert.ok(received instanceof Error);
        assert.equal((received as Error & { httpCode?: number }).httpCode, 400);
    });
});
