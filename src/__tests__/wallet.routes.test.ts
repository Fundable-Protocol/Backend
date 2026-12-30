import './helpers/testEnv';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';

import AppDataSource from '../config/persistence/data-source';
import AuditLogEntity from '../components/v1/audit/auditLog.entity';
import WalletEntity from '../components/v1/wallet/wallet.entity';
import type { IRequest } from '../types/global';
import { Network } from '../types/enums';
import {
    linkWallet,
    listMyWallets,
    listWallets,
    unlinkWallet,
} from '../components/v1/wallet/wallet.controller';

const VALID_STARKNET_ADDRESS =
    '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7';
const VALID_STARKNET_SIGNATURE = [
    '0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
    '0xfedcba0987654321fedcba0987654321fedcba0987654321fedcba0987654321',
];
const VALID_STELLAR_ADDRESS =
    'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const VALID_STELLAR_SIGNATURE = 'a'.repeat(128);

const createMockResponse = () => {
    const response: Partial<Response> & {
        statusCode: number;
        jsonData: any;
        status: (code: number) => any;
        json: (data: any) => any;
    } = {
        statusCode: 200,
        jsonData: null,
        status(code: number) {
            this.statusCode = code;
            return this;
        },
        json(data: any) {
            this.jsonData = data;
            return this;
        },
    };
    return response;
};

const withMockedDataSource = async (
    repos: Map<unknown, any>,
    fn: () => Promise<void>
) => {
    const originalIsInitialized = AppDataSource.isInitialized;
    const originalGetRepository = AppDataSource.getRepository.bind(AppDataSource);

    Object.defineProperty(AppDataSource, 'isInitialized', {
        value: true,
        configurable: true,
        writable: true,
    });
    (AppDataSource as any).getRepository = (entity: unknown) => {
        if (repos.has(entity)) {
            return repos.get(entity);
        }
        return originalGetRepository(entity as any);
    };

    try {
        await fn();
    } finally {
        Object.defineProperty(AppDataSource, 'isInitialized', {
            value: originalIsInitialized,
            configurable: true,
            writable: true,
        });
        (AppDataSource as any).getRepository = originalGetRepository;
    }
};

test('listWallets returns DB_NOT_READY when data source is not initialized', async () => {
    const res = createMockResponse();
    const req = { auth: { userId: 'user-123' } } as IRequest;

    await listWallets(req, res as Response);

    assert.equal(res.statusCode, 500);
    assert.equal(res.jsonData.success, false);
    assert.equal(res.jsonData.error.code, 'DB_NOT_READY');
    assert.match(res.jsonData.error.message, /Database not initialized/);
});

test('wallet routes are mounted on the API v1 router', async () => {
    const router = await import('../components/v1/routes.api.v1');
    assert.ok(router.default);
});

test('wallet route module registers expected routes', async () => {
    const mod = await import('../components/v1/wallet/wallet.routes');
    const router = mod.default as any;
    assert.ok(router);

    const routes = router.stack
        .filter((layer: any) => layer.route)
        .map((layer: any) => ({
            path: layer.route.path,
            methods: Object.keys(layer.route.methods),
        }));

    assert.ok(
        routes.some((r: any) => r.path === '/' && r.methods.includes('get'))
    );
    assert.ok(
        routes.some((r: any) => r.path === '/me' && r.methods.includes('get'))
    );
    assert.ok(
        routes.some(
            (r: any) => r.path === '/link' && r.methods.includes('post')
        )
    );
    assert.ok(
        routes.some(
            (r: any) => r.path === '/:id' && r.methods.includes('delete')
        )
    );
});

test('listMyWallets returns 401 when unauthenticated', async () => {
    const res = createMockResponse();
    const req = {} as IRequest;

    await listMyWallets(req, res as Response);

    assert.equal(res.statusCode, 401);
    assert.equal(res.jsonData.success, false);
    assert.equal(res.jsonData.error.code, 'AUTH_REQUIRED');
});

test('listMyWallets returns only wallets belonging to req.auth.userId', async () => {
    let capturedWhere: any = null;
    const expectedWallets = [
        {
            id: 'wallet-1',
            userId: 'user-123',
            address: VALID_STARKNET_ADDRESS,
            network: Network.MAINNET,
        },
    ];

    const walletRepo = {
        find: async (opts: any) => {
            capturedWhere = opts?.where;
            return expectedWallets;
        },
    };

    await withMockedDataSource(new Map([[WalletEntity, walletRepo]]), async () => {
        const res = createMockResponse();
        const req = { auth: { userId: 'user-123' } } as IRequest;

        await listMyWallets(req, res as Response);

        assert.equal(res.statusCode, 200);
        assert.equal(res.jsonData.success, true);
        assert.deepEqual(res.jsonData.data, expectedWallets);
        assert.deepEqual(capturedWhere, { userId: 'user-123' });
    });
});

test('linkWallet rejects invalid address format with 400', async () => {
    const res = createMockResponse();
    const req = {
        auth: { userId: 'user-123' },
        body: {
            address: 'not-a-valid-wallet',
            network: Network.MAINNET,
            message: 'Sign to link wallet',
            signature: VALID_STARKNET_SIGNATURE,
        },
    } as IRequest;

    await linkWallet(req, res as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonData.success, false);
    assert.equal(res.jsonData.error.code, 'VALIDATION_ERROR');
});

test('linkWallet rejects invalid ownership signature with 400', async () => {
    const res = createMockResponse();
    const req = {
        auth: { userId: 'user-123' },
        body: {
            address: VALID_STELLAR_ADDRESS,
            network: Network.TESTNET,
            message: 'Sign to link wallet',
            signature: 'too-short',
        },
    } as IRequest;

    await linkWallet(req, res as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.jsonData.success, false);
    assert.equal(res.jsonData.error.code, 'VALIDATION_ERROR');
});

test('linkWallet returns 409 Conflict for duplicate wallet address across accounts', async () => {
    const walletRepo = {
        findOne: async () => ({
            id: 'wallet-existing',
            userId: 'other-user',
            address: VALID_STARKNET_ADDRESS,
            network: Network.MAINNET,
        }),
    };

    await withMockedDataSource(new Map([[WalletEntity, walletRepo]]), async () => {
        const res = createMockResponse();
        const req = {
            auth: { userId: 'user-123' },
            body: {
                address: VALID_STARKNET_ADDRESS,
                network: Network.MAINNET,
                message: 'Link my StarkNet wallet',
                signature: VALID_STARKNET_SIGNATURE,
            },
        } as IRequest;

        await linkWallet(req, res as Response);

        assert.equal(res.statusCode, 409);
        assert.equal(res.jsonData.success, false);
        assert.equal(res.jsonData.error.code, 'WALLET_ALREADY_LINKED');
    });
});

test('linkWallet persists valid StarkNet and Stellar wallets and returns 201', async () => {
    const savedWallets: any[] = [];
    const walletRepo = {
        findOne: async () => null,
        create: (data: any) => ({ id: `wallet-${savedWallets.length + 1}`, ...data }),
        save: async (wallet: any) => {
            savedWallets.push(wallet);
            return wallet;
        },
    };

    await withMockedDataSource(new Map([[WalletEntity, walletRepo]]), async () => {
        const res1 = createMockResponse();
        const req1 = {
            auth: { userId: 'user-123' },
            body: {
                address: VALID_STARKNET_ADDRESS,
                network: Network.MAINNET,
                message: 'Link my StarkNet wallet',
                signature: VALID_STARKNET_SIGNATURE,
            },
        } as IRequest;

        await linkWallet(req1, res1 as Response);

        assert.equal(res1.statusCode, 201);
        assert.equal(res1.jsonData.success, true);
        assert.equal(res1.jsonData.data.userId, 'user-123');
        assert.equal(res1.jsonData.data.chainName, 'starknet');

        const res2 = createMockResponse();
        const req2 = {
            auth: { userId: 'user-123' },
            body: {
                address: VALID_STELLAR_ADDRESS,
                network: Network.TESTNET,
                message: 'Link my Stellar wallet',
                signature: VALID_STELLAR_SIGNATURE,
            },
        } as IRequest;

        await linkWallet(req2, res2 as Response);

        assert.equal(res2.statusCode, 201);
        assert.equal(res2.jsonData.success, true);
        assert.equal(res2.jsonData.data.userId, 'user-123');
        assert.equal(res2.jsonData.data.chainName, 'stellar');
    });
});

test('unlinkWallet returns 403 when user does not own the wallet', async () => {
    let removed = false;
    const walletRepo = {
        findOne: async () => ({
            id: 'wallet-99',
            userId: 'other-user',
            address: VALID_STARKNET_ADDRESS,
            network: Network.MAINNET,
        }),
        remove: async () => {
            removed = true;
        },
    };

    await withMockedDataSource(new Map([[WalletEntity, walletRepo]]), async () => {
        const res = createMockResponse();
        const req = {
            auth: { userId: 'user-123' },
            params: { id: 'wallet-99' },
        } as unknown as IRequest;

        await unlinkWallet(req, res as Response);

        assert.equal(res.statusCode, 403);
        assert.equal(res.jsonData.success, false);
        assert.equal(res.jsonData.error.code, 'FORBIDDEN');
        assert.equal(removed, false);
    });
});

test('unlinkWallet returns 404 when wallet does not exist', async () => {
    const walletRepo = {
        findOne: async () => null,
    };

    await withMockedDataSource(new Map([[WalletEntity, walletRepo]]), async () => {
        const res = createMockResponse();
        const req = {
            auth: { userId: 'user-123' },
            params: { id: 'missing-id' },
        } as unknown as IRequest;

        await unlinkWallet(req, res as Response);

        assert.equal(res.statusCode, 404);
        assert.equal(res.jsonData.success, false);
        assert.equal(res.jsonData.error.code, 'WALLET_NOT_FOUND');
    });
});

test('unlinkWallet removes owned wallet and writes an audit log entry', async () => {
    let removedWallet: any = null;
    let savedAudit: any = null;

    const walletRepo = {
        findOne: async () => ({
            id: 'wallet-1',
            userId: 'user-123',
            address: VALID_STARKNET_ADDRESS,
            network: Network.MAINNET,
        }),
        remove: async (wallet: any) => {
            removedWallet = wallet;
            return wallet;
        },
    };

    const auditRepo = {
        create: (data: any) => ({ auditId: 'audit-1', ...data }),
        save: async (entry: any) => {
            savedAudit = entry;
            return entry;
        },
    };

    await withMockedDataSource(
        new Map<unknown, any>([
            [WalletEntity, walletRepo],
            [AuditLogEntity, auditRepo],
        ]),
        async () => {
            const res = createMockResponse();
            const req = {
                auth: { userId: 'user-123' },
                params: { id: 'wallet-1' },
            } as unknown as IRequest;

            await unlinkWallet(req, res as Response);

            assert.equal(res.statusCode, 200);
            assert.equal(res.jsonData.success, true);
            assert.equal(res.jsonData.data.unlinked, true);
            assert.equal(removedWallet?.id, 'wallet-1');
            assert.equal(savedAudit?.action, 'WALLET_UNLINKED');
            assert.equal(savedAudit?.entity, 'wallet');
            assert.equal(savedAudit?.entityId, 'wallet-1');
            assert.equal(savedAudit?.userId, 'user-123');
        }
    );
});
