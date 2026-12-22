import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { createCampaign } from '../components/v1/campaign/campaign.controller';
import CampaignEntity from '../components/v1/campaign/campaign.entity';
import AuditLogEntity from '../components/v1/audit/auditLog.entity';
import WalletEntity from '../components/v1/wallet/wallet.entity';
import UserEntity from '../components/v1/user/user.entity';
import AppDataSource from '../config/persistence/data-source';
import type { IRequest } from '../types/global';
import type { Response } from 'express';

type MockResponse = {
    statusCode: number;
    body: any;
    status: (code: number) => MockResponse;
    json: (payload: any) => MockResponse;
};

const makeRes = (): MockResponse => {
    const res: MockResponse = {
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

const makeQueryBuilder = () => {
    const qb: any = {
        update: () => qb,
        set: () => qb,
        where: () => qb,
        execute: async () => ({ affected: 1 }),
    };
    return qb;
};

const makeRepo = (overrides: Record<string, unknown> = {}) => ({
    findOne: async () => null,
    create: (data: any) => ({ ...data }),
    save: async (data: any) => ({
        ...data,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
    }),
    createQueryBuilder: () => makeQueryBuilder(),
    ...overrides,
});

const validBody = {
    campaign_ref: 'ABCDE',
    target_amount: '1000',
    donation_token: '0x1',
    title: 'Test campaign',
};

const validAuth = {
    userId: 'user-1',
    walletAddress: '0xwallet',
};

let originalGetRepository: unknown;
let originalIsInitialized: boolean;
let originalCairoMock: string | undefined;

beforeEach(() => {
    originalGetRepository = (AppDataSource as any).getRepository;
    originalIsInitialized = AppDataSource.isInitialized;
    originalCairoMock = process.env.CAIRO_MOCK;
    process.env.CAIRO_MOCK = 'true';
});

afterEach(() => {
    (AppDataSource as any).getRepository = originalGetRepository;
    (AppDataSource as any).isInitialized = originalIsInitialized;
    if (originalCairoMock === undefined) {
        delete process.env.CAIRO_MOCK;
    } else {
        process.env.CAIRO_MOCK = originalCairoMock;
    }
});

const setRepositories = (overrides: {
    campaign?: Record<string, unknown>;
    audit?: Record<string, unknown>;
    wallet?: Record<string, unknown>;
    user?: Record<string, unknown>;
}) => {
    const campaignRepo = makeRepo(overrides.campaign);
    const auditRepo = makeRepo(overrides.audit);
    const walletRepo = makeRepo(overrides.wallet);
    const userRepo = makeRepo(overrides.user);

    (AppDataSource as any).getRepository = (entity: unknown) => {
        if (entity === CampaignEntity) return campaignRepo;
        if (entity === AuditLogEntity) return auditRepo;
        if (entity === WalletEntity) return walletRepo;
        if (entity === UserEntity) return userRepo;
        throw new Error('Unexpected repository');
    };
};

test('createCampaign requires authentication', async () => {
    const res = makeRes();
    const req = { body: validBody } as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 401);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'AUTH_REQUIRED');
});

test('createCampaign returns validation errors for an invalid body', async () => {
    const res = makeRes();
    const req = {
        auth: validAuth,
        body: { ...validBody, campaign_ref: 'BAD' },
    } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('createCampaign returns DB_NOT_READY when the data source is not initialized', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = false;
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'DB_NOT_READY');
});

test('createCampaign returns 201 with the created campaign', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({
        wallet: { findOne: async () => ({ balance: '100' }) },
    });
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.campaign_ref, validBody.campaign_ref);
    assert.equal(res.body.data.target_amount, validBody.target_amount);
    assert.ok(res.body.data.campaign_id);
    assert.ok(res.body.data.transaction_hash);
});

test('createCampaign maps MISSING_WALLET_ADDRESS errors to 400', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({});
    const req = {
        auth: { userId: 'user-1' },
        body: validBody,
    } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, 'MISSING_WALLET_ADDRESS');
});

test('createCampaign maps WALLET_NOT_FOUND errors to 400', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({
        wallet: { findOne: async () => null },
    });
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, 'WALLET_NOT_FOUND');
});

test('createCampaign maps INSUFFICIENT_BALANCE errors to 400', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({
        wallet: { findOne: async () => ({ balance: '0' }) },
    });
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error.code, 'INSUFFICIENT_BALANCE');
});

test('createCampaign maps DUPLICATE_CAMPAIGN_REF errors to 409', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({
        wallet: { findOne: async () => ({ balance: '100' }) },
        campaign: {
            findOne: async () => ({ transactionHash: '0xexisting' }),
        },
    });
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error.code, 'DUPLICATE_CAMPAIGN_REF');
});

test('createCampaign maps unexpected errors to 500', async () => {
    const res = makeRes();
    (AppDataSource as any).isInitialized = true;
    setRepositories({
        wallet: { findOne: async () => ({ balance: '100' }) },
        campaign: {
            save: async () => {
                throw new Error('database write failed');
            },
        },
    });
    const req = { auth: validAuth, body: validBody } as unknown as IRequest;

    await createCampaign(req, res as unknown as Response);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error.code, 'INTERNAL_ERROR');
    assert.equal(res.body.error.message, 'database write failed');
});
