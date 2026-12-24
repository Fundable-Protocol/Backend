import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';

import { errorHandlingMiddleware } from '../utils/errorHandler';
import {
  ConflictError,
  ForbiddenError,
  InvalidRequestError,
  NotFoundError,
} from '../utils/errorHandler';
import policyMiddleware from '../appMiddlewares/policy.middleware';
import { z } from 'zod';

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    locals: {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: any };
}

function createMockRequest(overrides: Record<string, unknown> = {}) {
  return {
    method: 'GET',
    originalUrl: '/test',
    url: '/test',
    headers: {},
    params: {},
    query: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

const noopNext = (() => undefined) as NextFunction;

async function runErrorMiddleware(error: unknown, res: Response) {
  await errorHandlingMiddleware(
    error as Error,
    createMockRequest() as any,
    res,
    noopNext
  );
}

describe('errorHandlingMiddleware', () => {
  it('returns status and message for API errors', async () => {
    const cases = [
      [new InvalidRequestError('Not authorized'), 401],
      [new NotFoundError('Resource not found'), 404],
      [new ForbiddenError('Forbidden'), 403],
      [new ConflictError('Conflict'), 409],
    ] as const;

    for (const [error, status] of cases) {
      const res = createMockResponse();
      await runErrorMiddleware(error, res);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.success, false);
      assert.equal(res.body.message, error.message);
    }
  });

  it('returns 500 for unexpected errors without leaking details', async () => {
    const res = createMockResponse();
    await runErrorMiddleware(new Error('Unexpected failure'), res);
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.success, false);
    assert.equal(JSON.stringify(res.body).includes('Unexpected failure'), false);
  });
});

describe('policyMiddleware', () => {
  const schema = z.object({
    name: z.string().min(1),
  });

  it('parses and stores valid data and calls next', () => {
    const req = createMockRequest({ body: { name: 'ok' } });
    const res = createMockResponse();
    let called = false;

    policyMiddleware(schema)(req as any, res, () => {
      called = true;
    });

    assert.equal(called, true);
    assert.deepEqual(req.body, { name: 'ok' });
  });

  it('returns a validation error for invalid data', () => {
    const req = createMockRequest({ body: { name: '' } });
    const res = createMockResponse();
    let called = false;

    policyMiddleware(schema)(req as any, res, () => {
      called = true;
    });

    assert.equal(called, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });
});
