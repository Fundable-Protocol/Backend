import './helpers/testEnv';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import {
    SorobanNetworkStatusService,
    SorobanRpcUnavailableError,
    resolveStellarNetworkName,
} from '../services/stellar/networkStatus.service';
import { createGetNetworkStatusHandler } from '../components/v1/network/network.controller';
import { createNetworkStatusRateLimiter } from '../components/v1/network/network.routes';

const createMockRpcFetch = (
    handlers: {
        getNetwork?: () => Response | Promise<Response>;
        getLatestLedger?: () => Response | Promise<Response>;
    },
    callLog?: string[]
): typeof fetch => {
    return (async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
            method?: string;
            id?: number;
        };
        const method = body.method ?? '';
        callLog?.push(method);

        if (method === 'getNetwork') {
            if (handlers.getNetwork) return handlers.getNetwork();
            return new Response(
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: body.id ?? 1,
                    result: {
                        passphrase: 'Test SDF Network ; September 2015',
                        protocolVersion: 22,
                    },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }

        if (method === 'getLatestLedger') {
            if (handlers.getLatestLedger) return handlers.getLatestLedger();
            return new Response(
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: body.id ?? 2,
                    result: {
                        id: 'abc123',
                        protocolVersion: 22,
                        sequence: 543210,
                    },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }

        throw new Error(`Unexpected RPC method: ${method}`);
    }) as typeof fetch;
};

const withServer = async (
    app: express.Express,
    fn: (baseUrl: string) => Promise<void>
) => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') {
        server.close();
        throw new Error('Failed to bind ephemeral port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    try {
        await fn(baseUrl);
    } finally {
        server.closeAllConnections?.();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
};

test('resolveStellarNetworkName maps known Stellar passphrases and falls back to custom', () => {
    assert.equal(
        resolveStellarNetworkName(
            'Public Global Stellar Network ; September 2015'
        ),
        'mainnet'
    );
    assert.equal(
        resolveStellarNetworkName('Test SDF Network ; September 2015'),
        'testnet'
    );
    assert.equal(
        resolveStellarNetworkName('Test SDF Future Network ; October 2022'),
        'futurenet'
    );
    assert.equal(
        resolveStellarNetworkName('Standalone Network ; February 2017'),
        'standalone'
    );
    assert.equal(resolveStellarNetworkName('Private Sandbox Network'), 'custom');
});

test('SorobanNetworkStatusService returns network status and caches within TTL', async () => {
    const calls: string[] = [];
    let currentTime = 1_000;

    const service = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        cacheTtlMs: 5_000,
        fetchFn: createMockRpcFetch({}, calls),
        now: () => currentTime,
    });

    const first = await service.getStatus();
    assert.deepEqual(first, {
        network: 'testnet',
        passphrase: 'Test SDF Network ; September 2015',
        latestLedger: 543210,
        protocolVersion: 22,
    });
    assert.equal(calls.length, 2);

    // Within TTL -> served from cache without additional RPC calls
    currentTime = 4_500;
    const second = await service.getStatus();
    assert.deepEqual(second, first);
    assert.equal(calls.length, 2);

    // After TTL expires -> refreshes from RPC
    currentTime = 6_001;
    const third = await service.getStatus();
    assert.deepEqual(third, first);
    assert.equal(calls.length, 4);
});

test('SorobanNetworkStatusService coalesces concurrent in-flight requests', async () => {
    const calls: string[] = [];
    const fetchFn = createMockRpcFetch(
        {
            getNetwork: async () => {
                await new Promise((r) => setTimeout(r, 20));
                return new Response(
                    JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        result: {
                            passphrase:
                                'Public Global Stellar Network ; September 2015',
                            protocolVersion: 21,
                        },
                    }),
                    { status: 200 }
                );
            },
        },
        calls
    );

    const service = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        cacheTtlMs: 5_000,
        fetchFn,
    });

    const [a, b] = await Promise.all([
        service.getStatus(),
        service.getStatus(),
    ]);
    assert.equal(a.network, 'mainnet');
    assert.deepEqual(a, b);
    assert.equal(calls.length, 2);
});

test('SorobanNetworkStatusService throws SorobanRpcUnavailableError on network failure and does not cache failure', async () => {
    let shouldFail = true;
    const service = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        cacheTtlMs: 5_000,
        fetchFn: createMockRpcFetch({
            getNetwork: async () => {
                if (shouldFail) {
                    throw new Error('ECONNREFUSED');
                }
                return new Response(
                    JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        result: {
                            passphrase: 'Test SDF Network ; September 2015',
                            protocolVersion: 22,
                        },
                    }),
                    { status: 200 }
                );
            },
        }),
    });

    await assert.rejects(
        () => service.getStatus(),
        (err: unknown) => {
            assert.ok(err instanceof SorobanRpcUnavailableError);
            assert.match(err.message, /ECONNREFUSED/);
            return true;
        }
    );

    shouldFail = false;
    const recovered = await service.getStatus();
    assert.equal(recovered.network, 'testnet');
    assert.equal(recovered.latestLedger, 543210);
});

test('SorobanNetworkStatusService rejects HTTP errors and JSON-RPC errors', async () => {
    const httpErrService = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        fetchFn: createMockRpcFetch({
            getLatestLedger: () => new Response('Bad Gateway', { status: 502 }),
        }),
    });

    await assert.rejects(
        () => httpErrService.getStatus(),
        (err: unknown) => {
            assert.ok(err instanceof SorobanRpcUnavailableError);
            assert.match(err.message, /HTTP 502/);
            return true;
        }
    );

    const rpcErrService = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        fetchFn: createMockRpcFetch({
            getNetwork: () =>
                new Response(
                    JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        error: { code: -32603, message: 'Internal RPC error' },
                    }),
                    { status: 200 }
                ),
        }),
    });

    await assert.rejects(
        () => rpcErrService.getStatus(),
        (err: unknown) => {
            assert.ok(err instanceof SorobanRpcUnavailableError);
            assert.match(err.message, /Internal RPC error/);
            return true;
        }
    );
});

test('GET /api/v1/network/status is unauthenticated, returns 200 on success, and enforces rate limiting', async () => {
    const service = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        cacheTtlMs: 5_000,
        fetchFn: createMockRpcFetch({}),
    });

    const app = express();
    app.get(
        '/api/v1/network/status',
        createNetworkStatusRateLimiter({ windowMs: 60_000, limit: 2 }),
        createGetNetworkStatusHandler(service)
    );

    await withServer(app, async (baseUrl) => {
        const res1 = await fetch(`${baseUrl}/api/v1/network/status`);
        assert.equal(res1.status, 200);
        const body1 = (await res1.json()) as {
            success: boolean;
            data: {
                network: string;
                passphrase: string;
                latestLedger: number;
                protocolVersion: number;
            };
        };
        assert.equal(body1.success, true);
        assert.deepEqual(body1.data, {
            network: 'testnet',
            passphrase: 'Test SDF Network ; September 2015',
            latestLedger: 543210,
            protocolVersion: 22,
        });

        const res2 = await fetch(`${baseUrl}/api/v1/network/status`);
        assert.equal(res2.status, 200);

        const res3 = await fetch(`${baseUrl}/api/v1/network/status`);
        assert.equal(res3.status, 429);
        const body3 = (await res3.json()) as {
            success: boolean;
            error: { code: string };
        };
        assert.equal(body3.success, false);
        assert.equal(body3.error.code, 'RATE_LIMITED');
    });
});

test('GET /api/v1/network/status returns 503 with a clear message when Soroban RPC is unreachable', async () => {
    const failingService = new SorobanNetworkStatusService({
        rpcUrl: 'https://rpc.example.test',
        fetchFn: (async () => {
            throw new Error('connect ETIMEDOUT');
        }) as typeof fetch,
    });

    const app = express();
    app.get(
        '/api/v1/network/status',
        createGetNetworkStatusHandler(failingService)
    );

    await withServer(app, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/v1/network/status`);
        assert.equal(res.status, 503);
        const body = (await res.json()) as {
            success: boolean;
            error: {
                code: string;
                message: string;
                details: { reason?: string };
            };
        };
        assert.equal(body.success, false);
        assert.equal(body.error.code, 'SOROBAN_RPC_UNAVAILABLE');
        assert.match(body.error.message, /unreachable/i);
        assert.match(String(body.error.details.reason ?? ''), /ETIMEDOUT/);
    });
});

test('network routes are mounted on the API v1 router', async () => {
    const apiRouter = await import('../components/v1/routes.api.v1');
    const networkRouter = await import(
        '../components/v1/network/network.routes'
    );
    assert.ok(apiRouter.default);
    assert.ok(networkRouter.default);
});
