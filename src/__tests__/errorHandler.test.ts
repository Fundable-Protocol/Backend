import './helpers/testEnv';

import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Response } from 'express';

import appConfigs from '../config';
import logger from '../utils/logger';
import responseMessages from '../utils/responseMessages';
import {
    AppError,
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    errorHandler,
    errorHandlingMiddleware,
} from '../utils/errorHandler';
import type { IRequest } from '../types/global';

type MockResponse = Response & { statusCode: number; body: unknown };

const createMockResponse = (): MockResponse => {
    const res = { statusCode: 200, body: undefined } as MockResponse;
    res.status = ((code: number) => {
        res.statusCode = code;
        return res;
    }) as Response['status'];
    res.json = ((data: unknown) => {
        res.body = data;
        return res;
    }) as Response['json'];
    return res;
};

const runMiddleware = async (err: Error) => {
    const res = createMockResponse();
    const next = mock.fn() as unknown as NextFunction;
    await errorHandlingMiddleware(err, {} as IRequest, res, next);
    return { res, next };
};

const originalFlags = {
    isDev: appConfigs.isDev,
    isLocalDev: appConfigs.isLocalDev,
    isTestMode: appConfigs.isTestMode,
};

const setMode = (mode: 'dev' | 'prod') => {
    appConfigs.isDev = mode === 'dev';
    appConfigs.isLocalDev = false;
    appConfigs.isTestMode = false;
};

let errorSpy: ReturnType<typeof mock.method>;

beforeEach(() => {
    mock.method(logger, 'info', () => logger);
    errorSpy = mock.method(logger, 'error', () => logger);
});

afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
    Object.assign(appConfigs, originalFlags);
});

describe('AppError subclasses', () => {
    it('AppError applies defaults and preserves the prototype chain', () => {
        const err = new AppError({ message: 'boom' } as never);

        assert.ok(err instanceof AppError);
        assert.ok(err instanceof Error);
        assert.equal(err.name, 'Error');
        assert.equal(err.httpCode, 500);
        assert.equal(err.type, 'OPERATIONAL');
        assert.deepEqual(err.extra, {});
        assert.equal(typeof err.stack, 'string');
    });

    const cases = [
        {
            Ctor: BadRequestError,
            make: () => new BadRequestError('bad', { field: 'x' }),
            name: 'BadRequestError',
            httpCode: 400,
            message: 'bad',
            extra: { field: 'x' },
        },
        {
            Ctor: NotFoundError,
            make: () => new NotFoundError('missing'),
            name: 'NotFoundError',
            httpCode: 404,
            message: 'missing',
            extra: {},
        },
        {
            Ctor: ConflictError,
            make: () => new ConflictError('dup', { id: 1 }),
            name: 'ConflictError',
            httpCode: 409,
            message: 'dup',
            extra: { id: 1 },
        },
        {
            Ctor: ForbiddenError,
            make: () => new ForbiddenError(),
            name: 'ForbiddenError',
            httpCode: 403,
            message: 'Forbidden.',
            extra: {},
        },
    ];

    for (const c of cases) {
        it(`${c.name} carries name, httpCode, API type and extra`, () => {
            const err = c.make();

            assert.ok(err instanceof c.Ctor);
            assert.ok(err instanceof AppError);
            assert.ok(err instanceof Error);
            assert.equal(err.name, c.name);
            assert.equal(err.httpCode, c.httpCode);
            assert.equal(err.message, c.message);
            assert.equal(err.type, 'API');
            assert.deepEqual(err.extra, c.extra);
        });
    }

    it('NotFoundError and ForbiddenError accept a custom status code', () => {
        assert.equal(new NotFoundError('gone', 410).httpCode, 410);
        assert.equal(new ForbiddenError('nope', 451).httpCode, 451);
        assert.equal(new ForbiddenError('nope').message, 'nope');
    });
});

describe('errorHandlingMiddleware', () => {
    for (const mode of ['dev', 'prod'] as const) {
        describe(`in ${mode} mode`, () => {
            beforeEach(() => setMode(mode));

            it('serializes API AppErrors with their status, message and extra', async () => {
                const { res, next } = await runMiddleware(
                    new BadRequestError('Invalid amount', { field: 'amount' })
                );

                assert.equal(res.statusCode, 400);
                assert.deepEqual(res.body, {
                    success: false,
                    message: 'Invalid amount',
                    extra: { field: 'amount' },
                });
                assert.equal((next as any).mock.callCount(), 0);
                assert.equal(errorSpy.mock.callCount(), 0);
            });

            it('omits extra when it is empty', async () => {
                const { res } = await runMiddleware(
                    new NotFoundError('Campaign not found')
                );

                assert.equal(res.statusCode, 404);
                assert.deepEqual(res.body, {
                    success: false,
                    message: 'Campaign not found',
                });
            });

            it('masks operational AppErrors behind a generic 500', async () => {
                const { res } = await runMiddleware(
                    new AppError({
                        name: 'DbError',
                        message: 'connection string leaked',
                        httpCode: 503,
                        type: 'OPERATIONAL',
                    })
                );

                assert.equal(res.statusCode, 500);
                assert.deepEqual(res.body, {
                    success: false,
                    message: responseMessages.tryAgain,
                });
                assert.ok(
                    !JSON.stringify(res.body).includes('connection string')
                );
            });

            it('masks unexpected Errors behind a generic 500 without leaking details', async () => {
                const { res } = await runMiddleware(
                    new Error('secret internal failure')
                );

                assert.equal(res.statusCode, 500);
                assert.deepEqual(res.body, {
                    success: false,
                    message: responseMessages.tryAgain,
                });
                const serialized = JSON.stringify(res.body);
                assert.ok(!serialized.includes('secret internal failure'));
                assert.ok(!serialized.includes('stack'));
            });
        });
    }

    it('logs operational errors only in dev mode', async () => {
        const operational = () =>
            new AppError({ name: 'OpError', message: 'op failure' } as never);

        setMode('prod');
        await runMiddleware(operational());
        assert.equal(errorSpy.mock.callCount(), 0);

        setMode('dev');
        await runMiddleware(operational());
        assert.equal(errorSpy.mock.callCount(), 1);
        const logged = JSON.parse(
            errorSpy.mock.calls[0].arguments[0] as string
        );
        assert.equal(logged.name, 'OpError');
        assert.equal(logged.message, responseMessages.tryAgain);
    });

    it('maps well-known library errors to client status codes', async () => {
        const named = (name: string, message = 'x') =>
            Object.assign(new Error(message), { name });

        const jwt = await runMiddleware(named('JsonWebTokenError'));
        assert.equal(jwt.res.statusCode, 401);
        assert.deepEqual(jwt.res.body, {
            success: false,
            message: 'Invalid token',
        });

        const expired = await runMiddleware(named('TokenExpiredError'));
        assert.equal(expired.res.statusCode, 401);
        assert.deepEqual(expired.res.body, {
            success: false,
            message: 'Token expired',
        });

        const syntax = await runMiddleware(named('SyntaxError', 'bad json'));
        assert.equal(syntax.res.statusCode, 400);
        assert.deepEqual(syntax.res.body, {
            success: false,
            message: 'bad json',
        });

        const multer = await runMiddleware(named('MulterError', 'too big'));
        assert.equal(multer.res.statusCode, 400);

        // ValidationError is treated as OPERATIONAL, so the client sees a masked 500.
        const validation = await runMiddleware(named('ValidationError'));
        assert.equal(validation.res.statusCode, 500);
        assert.deepEqual(validation.res.body, {
            success: false,
            message: responseMessages.tryAgain,
        });
    });
});

describe('errorHandler.handleErrorResponse', () => {
    it('always throws an AppError and honours an explicit status code', () => {
        assert.throws(
            () =>
                errorHandler.handleErrorResponse(
                    new BadRequestError('bad'),
                    422
                ),
            (err: unknown) =>
                err instanceof AppError &&
                err.httpCode === 422 &&
                err.message === 'bad' &&
                err.type === 'API'
        );
    });
});

describe('errorHandler.handleError', () => {
    it('does nothing for API errors', async () => {
        const exit = mock.method(process, 'exit', () => undefined as never);
        await errorHandler.handleError(new ConflictError('dup'));
        assert.equal(errorSpy.mock.callCount(), 0);
        assert.equal(exit.mock.callCount(), 0);
    });

    it('logs and schedules process exit for unexpected (critical) errors', async () => {
        mock.timers.enable({ apis: ['setTimeout'] });
        const exit = mock.method(process, 'exit', () => undefined as never);

        await errorHandler.handleError(new Error('crash'), {
            originalUrl: '/v1/test',
            method: 'POST',
            body: { a: 1 },
            params: {},
            query: {},
        } as unknown as IRequest);

        assert.equal(errorSpy.mock.callCount(), 1);
        const logged = JSON.parse(
            errorSpy.mock.calls[0].arguments[0] as string
        );
        assert.equal(logged.message, 'crash');
        assert.equal(logged.url, '/v1/test');
        assert.equal(logged.method, 'POST');
        assert.deepEqual(logged.body, { a: 1 });

        assert.equal(exit.mock.callCount(), 0);
        mock.timers.tick(500);
        assert.equal(exit.mock.callCount(), 1);
        assert.deepEqual(exit.mock.calls[0].arguments, [1]);
    });
});
