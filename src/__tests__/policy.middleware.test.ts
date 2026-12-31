import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';

import policyMiddleware from '../appMiddlewares/policy.middleware';

type MockRes = {
    statusCode: number;
    body: any;
    status: (code: number) => MockRes;
    json: (payload: any) => MockRes;
};

const makeRes = (): MockRes => {
    const res: MockRes = {
        statusCode: 0,
        body: undefined,
        status(code: number) {
            res.statusCode = code;
            return res;
        },
        json(payload: any) {
            res.body = payload;
            return res;
        },
    };
    return res;
};

const schema = z.object({
    name: z.string().min(1, 'Must not be empty'),
});

test('policyMiddleware returns 400 for an invalid body', () => {
    const req: any = { body: { name: '' } };
    const res = makeRes();
    let nextCalled = false;

    policyMiddleware(schema)(req, res as any, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(res.body.error.message, 'name must not be empty');
});

test('policyMiddleware returns 400 for an invalid query', () => {
    const req: any = { query: { name: 123 } };
    const res = makeRes();
    let nextCalled = false;

    policyMiddleware(schema, 'query')(req, res as any, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.match(res.body.error.message, /^name /);
});

test('policyMiddleware returns 400 for invalid params', () => {
    const req: any = { params: {} };
    const res = makeRes();
    let nextCalled = false;

    policyMiddleware(schema, 'params')(req, res as any, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.match(res.body.error.message, /^name /);
});

test('policyMiddleware formats messages cleanly when the issue path is empty', () => {
    const rootSchema = z.string().refine(() => false, {
        message: 'Invalid value',
    });
    const req: any = { body: 'value' };
    const res = makeRes();

    policyMiddleware(rootSchema)(req, res as any, () => {});

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.equal(res.body.error.message, 'invalid value');
});

test('policyMiddleware forwards non-Zod errors to next', () => {
    const originalParse = schema.parse;
    schema.parse = () => {
        throw new Error('unexpected failure');
    };

    try {
        const req: any = { body: { name: 'ok' } };
        const res = makeRes();
        let captured: unknown;
        const next = (err: unknown) => {
            captured = err;
        };

        policyMiddleware(schema)(req, res as any, next);

        assert.ok(captured instanceof Error);
        assert.equal((captured as Error).message, 'unexpected failure');
        assert.equal(res.statusCode, 0);
    } finally {
        schema.parse = originalParse;
    }
});
