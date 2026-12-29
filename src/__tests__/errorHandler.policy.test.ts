import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

import policyMiddleware from '../appMiddlewares/policy.middleware';
import {
    AppError,
    BadRequestError,
    NotFoundError,
    UnAuthorizedError,
    ForbiddenError,
    ConflictError,
    errorHandlingMiddleware,
} from '../utils/errorHandler';

const createResponse = () => {
    const res: any = {
        statusCode: 200,
        body: undefined,
        locals: {},
    };
    res.status = (code: number) => {
        res.statusCode = code;
        return res;
    };
    res.json = (body: unknown) => {
        res.body = body;
        return res;
    };
    return res;
};

describe('policyMiddleware', () => {
    it('parses a valid body and calls next', () => {
        const schema = z.object({ name: z.string() });
        const req: any = { body: { name: 'Ada' } };
        const res = createResponse();
        let nextCalls = 0;
        policyMiddleware(schema)(req, res, () => {
            nextCalls += 1;
        });
        assert.equal(nextCalls, 1);
        assert.deepEqual(req.body, { name: 'Ada' });
    });

    it('returns a 400 validation error for an invalid body', () => {
        const schema = z.object({ name: z.string() });
        const req: any = { body: { name: 42 } };
        const res = createResponse();
        let nextCalls = 0;
        policyMiddleware(schema)(req, res, () => {
            nextCalls += 1;
        });
        assert.equal(nextCalls, 0);
        assert.equal(res.statusCode, 400);
        assert.equal(res.body.success, false);
        assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    });

    it('forwards non-validation errors to next', () => {
        const error = new Error('boom');
        const schema: any = {
            parse() {
                throw error;
            },
        };
        const req: any = { body: {} };
        const res = createResponse();
        let received: unknown;
        policyMiddleware(schema)(req, res, (err: unknown) => {
            received = err;
        });
        assert.equal(received, error);
    });
});

describe('AppError hierarchy', () => {
    it('uses the expected HTTP status codes and names', () => {
        const badRequest = new BadRequestError('bad');
        assert.equal(badRequest.httpCode, 400);
        assert.equal(badRequest.name, 'BadRequestError');

        const notFound = new NotFoundError('missing');
        assert.equal(notFound.httpCode, 404);
        assert.equal(notFound.name, 'NotFoundError');

        const unauthorized = new UnAuthorizedError('denied');
        assert.equal(unauthorized.httpCode, 401);
        assert.equal(unauthorized.name, 'UnAuthorizedError');

        const forbidden = new ForbiddenError();
        assert.equal(forbidden.httpCode, 403);
        assert.equal(forbidden.message, 'Forbidden.');

        const conflict = new ConflictError('dup');
        assert.equal(conflict.httpCode, 409);
        assert.equal(conflict.name, 'ConflictError');
    });

    it('defaults AppError to a 500 operational error', () => {
        const error = new AppError({ name: 'Boom', message: 'failed' });
        assert.equal(error.httpCode, 500);
        assert.equal(error.type, 'OPERATIONAL');
        assert.equal(error.message, 'failed');
    });
});

describe('errorHandlingMiddleware', () => {
    it('returns a JSON error envelope for API errors', async () => {
        const req: any = { method: 'GET', originalUrl: '/test', requestId: 'req-1' };
        const res = createResponse();
        await errorHandlingMiddleware(new NotFoundError('not here'), req, res, () => {});
        assert.equal(res.statusCode, 404);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, 'not here');
    });

    it('maps oversized payloads to 413', async () => {
        const req: any = { method: 'POST', originalUrl: '/test', requestId: 'req-2' };
        const res = createResponse();
        const error = Object.assign(new Error('too big'), {
            name: 'PayloadTooLargeError',
            type: 'entity.too.large',
        });
        await errorHandlingMiddleware(error as any, req, res, () => {});
        assert.equal(res.statusCode, 413);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, 'Request entity too large');
    });

    it('returns a generic 500 for unexpected errors', async () => {
        const req: any = { method: 'GET', originalUrl: '/test', requestId: 'req-3' };
        const res = createResponse();
        await errorHandlingMiddleware(new Error('unexpected'), req, res, () => {});
        assert.equal(res.statusCode, 500);
        assert.equal(res.body.success, false);
    });
});
