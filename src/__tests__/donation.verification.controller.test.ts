import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';
import { TEST_JWT_SECRET } from './helpers/testEnv';

import donationRoutes from '../components/v1/Donation/donation.routes';
import AppDataSource from '../config/persistence/data-source';
import type { DonationEntity } from '../components/v1/Donation/donation.entity';
import { DonationStatus } from '../types/enums';

const makeRepo = () => {
    const data: DonationEntity[] = [];
    const repo: any = {
        data,
        async findOne(arg: any) {
            const where = arg?.where ?? {};
            return (
                data.find((item) =>
                    Object.entries(where).every(([key, value]) => (item as any)[key] === value)
                ) ?? null
            );
        },
        create(partial: Partial<DonationEntity>) {
            return { ...partial } as DonationEntity;
        },
        async save(entity: any) {
            if (entity.transactionHash) {
                const dup = data.find(
                    (d: any) => d.transactionHash === entity.transactionHash && d.id !== entity.id
                );
                if (dup) {
                    const err: any = new Error('dup');
                    err.code = '23505';
                    throw err;
                }
            }
            const idx = data.findIndex((d: any) => d.id === entity.id);
            if (idx >= 0) {
                data[idx] = { ...data[idx], ...entity } as any;
                return data[idx];
            }
            const persisted = {
                id: entity.id ?? `don_${data.length + 1}`,
                status: entity.status ?? DonationStatus.PENDING,
                ...entity,
            } as DonationEntity;
            data.push(persisted);
            return persisted;
        },
        createQueryBuilder() {
            const qb: any = {
                _wheres: [] as any[],
                where() { return qb; },
                andWhere() { return qb; },
                orderBy() { return qb; },
                skip() { return qb; },
                take() { return qb; },
                select() { return qb; },
                addSelect() { return qb; },
                async getCount() { return data.length; },
                async getMany() { return data; },
                async getRawOne() {
                    return { totalDonations: '0', totalAmount: '0', totalUsdAmount: '0', uniqueDonors: '0' };
                },
            };
            return qb;
        },
    };
    return repo;
};

const makeApp = (repo: any) => {
    const app = express();
    app.use(express.json());
    (AppDataSource as any).isInitialized = true;
    (AppDataSource as any).getRepository = () => repo;
    app.use('/donations', donationRoutes);
    return app;
};

const makeRequest = async (app: express.Express, path: string, init?: RequestInit) => {
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const address = server.address() as AddressInfo;
    try {
        const response = await fetch(`http://127.0.0.1:${address.port}${path}`, init);
        return { response, server };
    } catch (error) {
        server.close();
        throw error;
    }
};

const closeServer = (server: any) =>
    new Promise<void>((resolve, reject) => {
        server.closeAllConnections?.();
        server.close((error?: Error) => (error ? reject(error) : resolve()));
    });

const bearerToken = (userId: string, role?: string) =>
    jwt.sign({ sub: userId, role }, TEST_JWT_SECRET);

test('POST /donations/:id/verify returns 400 when verifier is not configured', async () => {
    const prev = process.env.STARKNET_RPC_URL;
    const prev2 = process.env.CAIRO_RPC_URL;
    delete process.env.STARKNET_RPC_URL;
    delete process.env.CAIRO_RPC_URL;
    try {
        const repo = makeRepo();
        await repo.save({
            id: '550e8400-e29b-41d4-a716-446655440000',
            campaignId: '0xcamp1',
            donorAddress: '0x1234567890abcdef1234567890abcdef12345678',
            tokenAddress: '0xabcdef1234567890abcdef1234567890abcdef12',
            tokenSymbol: 'USDC',
            tokenDecimals: 6,
            amount: '100',
            transactionHash: '0xabc123',
            status: DonationStatus.PENDING,
            network: 'mainnet',
        });
        const app = makeApp(repo);
        const { response, server } = await makeRequest(
            app,
            '/donations/550e8400-e29b-41d4-a716-446655440000/verify',
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${bearerToken('user_1')}`,
                    authorization: `Bearer ${bearerToken('user-1')}`,
                },
                body: JSON.stringify({}),
            }
        );
        const body = (await response.json()) as any;
        assert.equal(response.status, 400);
        assert.equal(body.success, false);
        assert.equal(body.error.code, 'VERIFIER_NOT_CONFIGURED');
        await closeServer(server);
    } finally {
        if (prev === undefined) delete process.env.STARKNET_RPC_URL;
        else process.env.STARKNET_RPC_URL = prev;
        if (prev2 === undefined) delete process.env.CAIRO_RPC_URL;
        else process.env.CAIRO_RPC_URL = prev2;
    }
});

test('POST /donations/:id/verify returns 404 for missing donation', async () => {
    const prev = process.env.STARKNET_RPC_URL;
    process.env.STARKNET_RPC_URL = 'http://localhost:5050';
    try {
        const repo = makeRepo();
        const app = makeApp(repo);
        const { response, server } = await makeRequest(
            app,
            '/donations/550e8400-e29b-41d4-a716-446655440000/verify',
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${bearerToken('user_1')}`,
                    authorization: `Bearer ${bearerToken('user-1')}`,
                },
                body: JSON.stringify({}),
            }
        );
        const body = (await response.json()) as any;
        assert.equal(response.status, 404);
        assert.equal(body.error.code, 'NOT_FOUND');
        await closeServer(server);
    } finally {
        if (prev === undefined) delete process.env.STARKNET_RPC_URL;
        else process.env.STARKNET_RPC_URL = prev;
    }
});

test('POST /donations/:id/verify requires auth', async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const { response, server } = await makeRequest(
        app,
        '/donations/550e8400-e29b-41d4-a716-446655440000/verify',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    );
    const body = (await response.json()) as any;
    assert.equal(response.status, 401);
    assert.equal(body.error.code, 'AUTH_MISSING_TOKEN');
    await closeServer(server);
});

test('POST /donations/:id/verify rejects invalid id param', async () => {
    const repo = makeRepo();
    const app = makeApp(repo);
    const { response, server } = await makeRequest(app, '/donations/not-a-uuid/verify', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${bearerToken('user_1')}`,
            authorization: `Bearer ${bearerToken('user-1')}`,
        },
        body: JSON.stringify({}),
    });
    const body = (await response.json()) as any;
    assert.equal(response.status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    await closeServer(server);
});
