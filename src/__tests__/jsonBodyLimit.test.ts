import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';

// Ensure required config env vars are present before importing modules that load src/config
process.env.DATABASE_URL ??= 'postgres://user:password@localhost:5432/test_db';
process.env.DATABASE_PORT ??= '5432';
process.env.JWT_SECRET ??= 'a'.repeat(32);
process.env.HASH_PEPPER ??= 'b'.repeat(16);
process.env.NODE_ENV ??= 'development';

test('express.json limit returns 413 with standard error envelope for oversized JSON', async () => {
    const { errorHandlingMiddleware } = await import('../utils/errorHandler');

    const app = express();
    app.use(express.json({ limit: '100b' }));
    app.post('/echo', (req, res) => {
        res.status(200).json({ success: true, data: req.body });
    });
    app.use(errorHandlingMiddleware);

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });

    try {
        const { port } = server.address() as AddressInfo;
        const url = `http://127.0.0.1:${port}/echo`;

        // Within limit
        const okRes = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ hello: 'world' }),
        });
        assert.equal(okRes.status, 200);
        const okBody = (await okRes.json()) as { success: boolean };
        assert.equal(okBody.success, true);

        // Exceeds limit
        const oversizedRes = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ payload: 'x'.repeat(512) }),
        });
        assert.equal(oversizedRes.status, 413);
        const oversizedBody = (await oversizedRes.json()) as {
            success: boolean;
            message: string;
        };
        assert.equal(oversizedBody.success, false);
        assert.equal(oversizedBody.message, 'Request entity too large');
    } finally {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    }
});

test('config provides JSON_BODY_LIMIT with a sensible default', async () => {
    const { config } = await import('../config');
    assert.equal(typeof config.JSON_BODY_LIMIT, 'string');
    assert.ok(config.JSON_BODY_LIMIT.length > 0);
});
