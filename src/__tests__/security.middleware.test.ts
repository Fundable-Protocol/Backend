import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

import cors from 'cors';
import express from 'express';

import {
    parseAllowedOrigins,
    parseRuntimeConfig,
    parseTrustProxy,
} from '../config';
import {
    createCorsOptions,
    createRateLimiter,
} from '../appMiddlewares/security.middleware';
import { errorHandlingMiddleware } from '../utils/errorHandler';

async function withServer(
    app: express.Express,
    run: (baseUrl: string) => Promise<void>
) {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
        await run(`http://127.0.0.1:${port}`);
    } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve, reject) =>
            server.close((err) => (err ? reject(err) : resolve()))
        );
    }
}

test('parseAllowedOrigins parses comma-separated origins and strips trailing slashes', () => {
    assert.deepEqual(
        parseAllowedOrigins(
            'https://app.fundable.finance/, https://admin.fundable.finance ',
            true
        ),
        ['https://app.fundable.finance', 'https://admin.fundable.finance']
    );
    assert.deepEqual(parseAllowedOrigins(undefined, true), []);
    assert.deepEqual(parseAllowedOrigins(undefined, false), [
        'http://localhost:3000',
        'http://localhost:3001',
    ]);
    assert.throws(() => parseAllowedOrigins('not-a-url', true));
    assert.throws(() => parseAllowedOrigins('ftp://example.com', true));
});

test('parseTrustProxy parses booleans, hop counts, and subnet keywords safely', () => {
    assert.equal(parseTrustProxy(undefined), false);
    assert.equal(parseTrustProxy('false'), false);
    assert.equal(parseTrustProxy('0'), false);
    assert.equal(parseTrustProxy('true'), true);
    assert.equal(parseTrustProxy('1'), 1);
    assert.equal(parseTrustProxy('2'), 2);
    assert.equal(parseTrustProxy('loopback'), 'loopback');
    assert.equal(parseTrustProxy('loopback, 10.0.0.1/8'), 'loopback, 10.0.0.1/8');
    assert.throws(() => parseTrustProxy('invalid-proxy-value'));
});

test('parseRuntimeConfig loads ALLOWED_ORIGINS and TRUST_PROXY from env', () => {
    const parsed = parseRuntimeConfig({
        NODE_ENV: 'production',
        PORT: '4000',
        ALLOWED_ORIGINS: 'https://fundable.example,https://staging.fundable.example',
        TRUST_PROXY: '1',
    });

    assert.equal(parsed.PORT, 4000);
    assert.deepEqual(parsed.ALLOWED_ORIGINS, [
        'https://fundable.example',
        'https://staging.fundable.example',
    ]);
    assert.equal(parsed.TRUST_PROXY, 1);
});

test('production CORS allows configured origins and rejects unlisted origins', async () => {
    const app = express();
    app.use(
        cors(
            createCorsOptions({
                allowedOrigins: ['https://app.fundable.example'],
                allowAllInDev: false,
            })
        )
    );
    app.get('/ping', (_req, res) => {
        res.status(200).json({ ok: true });
    });
    app.use(errorHandlingMiddleware);

    await withServer(app, async (baseUrl) => {
        const allowed = await fetch(`${baseUrl}/ping`, {
            headers: { Origin: 'https://app.fundable.example' },
        });
        assert.equal(allowed.status, 200);
        assert.equal(
            allowed.headers.get('access-control-allow-origin'),
            'https://app.fundable.example'
        );

        const rejected = await fetch(`${baseUrl}/ping`, {
            headers: { Origin: 'https://evil.example' },
        });
        assert.equal(rejected.status, 403);
        const body = (await rejected.json()) as {
            success: boolean;
            message: string;
        };
        assert.equal(body.success, false);
        assert.equal(body.message, 'Not allowed by CORS');
    });
});

test('trust proxy separates rate-limit buckets by X-Forwarded-For and returns standard sendError 429 envelope', async () => {
    const app = express();
    app.set('trust proxy', parseTrustProxy('1'));
    app.use(
        '/write',
        createRateLimiter({
            windowMs: 60_000,
            limit: 2,
            message: 'Too many write requests.',
        })
    );
    app.post('/write', (_req, res) => {
        res.status(201).json({ ok: true });
    });

    await withServer(app, async (baseUrl) => {
        const first = await fetch(`${baseUrl}/write`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '203.0.113.10' },
        });
        assert.equal(first.status, 201);
        assert.equal(first.headers.get('ratelimit-limit'), '2');
        assert.equal(first.headers.get('ratelimit-remaining'), '1');
        assert.ok(first.headers.get('ratelimit-reset'));

        const second = await fetch(`${baseUrl}/write`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '203.0.113.10' },
        });
        assert.equal(second.status, 201);
        assert.equal(second.headers.get('ratelimit-remaining'), '0');

        const third = await fetch(`${baseUrl}/write`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '203.0.113.10' },
        });
        assert.equal(third.status, 429);
        const errorBody = (await third.json()) as {
            success: boolean;
            error: {
                code: string;
                message: string;
                details: { limit: number; windowSeconds: number };
            };
        };
        assert.equal(errorBody.success, false);
        assert.equal(errorBody.error.code, 'RATE_LIMITED');
        assert.equal(errorBody.error.message, 'Too many write requests.');
        assert.equal(errorBody.error.details.limit, 2);
        assert.equal(errorBody.error.details.windowSeconds, 60);

        // Different proxied client IP should get its own independent bucket.
        const otherClient = await fetch(`${baseUrl}/write`, {
            method: 'POST',
            headers: { 'X-Forwarded-For': '203.0.113.25' },
        });
        assert.equal(otherClient.status, 201);
        assert.equal(otherClient.headers.get('ratelimit-remaining'), '1');
    });
});
