import './helpers/testEnv';
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { Writable } from 'node:stream';
import type { Response, NextFunction } from 'express';
import winston from 'winston';

import {
    requestIdMiddleware,
    getRequestId,
    isValidRequestId,
    REQUEST_ID_HEADER,
} from '../appMiddlewares/requestId.middleware';
import {
    BadRequestError,
    AppError,
    errorHandlingMiddleware,
} from '../utils/errorHandler';
import { sendError } from '../utils/apiResponse';
import logger from '../utils/logger';
import type { IRequest } from '../types/global';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const createMockResponse = () => {
    const headers: Record<string, string | number | readonly string[]> = {};
    const res: Partial<Response> & {
        body?: unknown;
        headers: typeof headers;
    } = {
        locals: {},
        headers,
        setHeader(name: string, value: string | number | readonly string[]) {
            headers[name.toLowerCase()] = value;
            return res as Response;
        },
        status(code: number) {
            res.statusCode = code;
            return res as Response;
        },
        json(data: unknown) {
            res.body = data;
            return res as Response;
        },
    };
    return res as Response & { body?: Record<string, unknown>; headers: typeof headers };
};

describe('requestIdMiddleware', () => {
    it('reuses a valid incoming X-Request-Id and echoes it in response header', () => {
        const incomingId = 'req-12345_abc.DEF';
        const req = { headers: { 'x-request-id': incomingId } } as IRequest;
        const res = createMockResponse();
        let capturedContextId: string | undefined;

        const next: NextFunction = () => {
            capturedContextId = getRequestId();
        };

        requestIdMiddleware(req, res, next);

        assert.strictEqual(res.headers[REQUEST_ID_HEADER.toLowerCase()], incomingId);
        assert.strictEqual(res.locals.requestId, incomingId);
        assert.strictEqual(req.requestId, incomingId);
        assert.strictEqual(capturedContextId, incomingId);
    });

    it('generates a ULID when X-Request-Id is missing', () => {
        const req = { headers: {} } as IRequest;
        const res = createMockResponse();
        let capturedContextId: string | undefined;

        const next: NextFunction = () => {
            capturedContextId = getRequestId();
        };

        requestIdMiddleware(req, res, next);

        const echoed = res.headers[REQUEST_ID_HEADER.toLowerCase()];
        assert.strictEqual(typeof echoed, 'string');
        assert.match(echoed as string, ULID_PATTERN);
        assert.strictEqual(res.locals.requestId, echoed);
        assert.strictEqual(req.requestId, echoed);
        assert.strictEqual(capturedContextId, echoed);
    });

    it('replaces invalid incoming X-Request-Id values with a generated ULID', () => {
        const invalidIds = [
            '',
            '   ',
            'bad id with spaces',
            'inject\r\nX-Evil: 1',
            '<script>alert(1)</script>',
            'a'.repeat(129),
        ];

        for (const invalid of invalidIds) {
            assert.strictEqual(isValidRequestId(invalid), false);

            const req = { headers: { 'x-request-id': invalid } } as IRequest;
            const res = createMockResponse();
            let nextCalled = false;

            requestIdMiddleware(req, res, () => {
                nextCalled = true;
            });

            assert.strictEqual(nextCalled, true);
            const echoed = res.headers[REQUEST_ID_HEADER.toLowerCase()];
            assert.notStrictEqual(echoed, invalid);
            assert.match(echoed as string, ULID_PATTERN);
            assert.strictEqual(res.locals.requestId, echoed);
        }
    });

    it('propagates requestId into winston log lines emitted during the request', () => {
        const incomingId = 'log-trace-01';
        const req = { headers: { 'x-request-id': incomingId } } as IRequest;
        const res = createMockResponse();
        const logLines: string[] = [];

        const captureStream = new Writable({
            write(chunk, _encoding, callback) {
                logLines.push(chunk.toString());
                callback();
            },
        });
        const streamTransport = new winston.transports.Stream({
            stream: captureStream,
        });

        logger.add(streamTransport);
        try {
            requestIdMiddleware(req, res, () => {
                logger.info('request-scoped message', { route: '/test' });
            });
        } finally {
            logger.remove(streamTransport);
        }

        assert.ok(logLines.length > 0, 'Expected at least one captured log line');
        const parsed = JSON.parse(logLines[logLines.length - 1]) as Record<string, unknown>;
        assert.strictEqual(parsed.requestId, incomingId);
        assert.strictEqual(parsed.message, 'request-scoped message');
        assert.strictEqual(parsed.route, '/test');
    });

    it('includes requestId in API error responses from errorHandlingMiddleware', async () => {
        const incomingId = 'err-api-001';
        const req = { headers: { 'x-request-id': incomingId } } as IRequest;
        const res = createMockResponse();

        let errorPromise: Promise<unknown> | undefined;
        requestIdMiddleware(req, res, () => {
            errorPromise = errorHandlingMiddleware(
                new BadRequestError('Invalid payload'),
                req,
                res,
                () => {}
            );
        });

        await errorPromise;

        assert.strictEqual(res.statusCode, 400);
        assert.strictEqual(res.headers[REQUEST_ID_HEADER.toLowerCase()], incomingId);
        assert.deepStrictEqual(res.body, {
            success: false,
            message: 'Invalid payload',
            requestId: incomingId,
        });
    });

    it('includes requestId in 500 operational error responses from errorHandlingMiddleware', async () => {
        const incomingId = 'err-op-002';
        const req = { headers: { 'x-request-id': incomingId } } as IRequest;
        const res = createMockResponse();

        let errorPromise: Promise<unknown> | undefined;
        requestIdMiddleware(req, res, () => {
            errorPromise = errorHandlingMiddleware(
                new AppError({
                    name: 'DatabaseError',
                    message: 'Connection lost',
                    httpCode: 500,
                    type: 'OPERATIONAL',
                }),
                req,
                res,
                () => {}
            );
        });

        await errorPromise;

        assert.strictEqual(res.statusCode, 500);
        assert.strictEqual(res.headers[REQUEST_ID_HEADER.toLowerCase()], incomingId);
        assert.strictEqual(res.body?.success, false);
        assert.strictEqual(res.body?.requestId, incomingId);
    });

    it('includes requestId in sendError responses when set on res.locals', () => {
        const incomingId = 'err-send-003';
        const req = { headers: { 'x-request-id': incomingId } } as IRequest;
        const res = createMockResponse();

        requestIdMiddleware(req, res, () => {
            sendError(res, 422, {
                code: 'VALIDATION_ERROR',
                message: 'Invalid input',
            });
        });

        assert.strictEqual(res.statusCode, 422);
        assert.strictEqual(res.body?.success, false);
        assert.strictEqual(res.body?.requestId, incomingId);
    });
});
