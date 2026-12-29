import './helpers/testEnv';
import test from 'node:test';
import assert from 'node:assert/strict';

// The controller imports the TypeORM data source, which validates DB env vars at
// module load (via the eagerly-built app config). Provide dummy values BEFORE any
// module that reads config is imported. The data source is never initialized, so
// isInitialized stays false. Imports that pull in config are done dynamically
// inside the tests so these assignments run first.
process.env.DATABASE_HOST ||= 'localhost';
process.env.DATABASE_PORT ||= '5432';
process.env.DATABASE_USERNAME ||= 'test';
process.env.DATABASE_PASSWORD ||= 'test';
process.env.DATABASE_NAME ||= 'test';
process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
process.env.JWT_SECRET ||= 'test_jwt_secret_at_least_32_characters';
process.env.HASH_PEPPER ||= 'test_hash_pepper_at_least_16';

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

type Controller =
    typeof import('../components/v1/distribution/distribution.controller');

let cached: Controller | null = null;
const loadController = async (): Promise<Controller> => {
    if (!cached) {
        cached = await import(
            '../components/v1/distribution/distribution.controller'
        );
    }
    return cached;
};

const sampleDistribution = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    userAddress: '0xuser',
    transactionHash: null,
    tokenAddress: '0xtoken',
    tokenSymbol: 'USDC',
    tokenDecimals: 6,
    totalAmount: '1000',
    feeAmount: '10',
    usdRate: '0',
    totalUsdAmount: '0',
    totalRecipients: 5,
    distributionType: 'airdrop',
    chainName: '',
    status: 'pending',
    blockNumber: null,
    blockTimestamp: null,
    network: 'mainnet',
    createdAt: new Date(),
    metadata: null,
};

test('createDistribution returns 201 with shared success shape', async () => {
    const { createDistribution } = await loadController();
    const service = {
        createDistribution: async () => sampleDistribution,
    };
    const req: any = { body: {} };
    const res = makeRes();

    await createDistribution(() => service as any)(req, res as any);

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.id, sampleDistribution.id);
});

test('createDistribution returns 503 DB_NOT_READY when data source is not initialized', async () => {
    const { createDistribution } = await loadController();
    const req: any = { body: {} };
    const res = makeRes();

    // Use the default resolver, which checks the (uninitialized) data source.
    await createDistribution()(req, res as any);

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'DB_NOT_READY');
});

test('createDistribution returns 500 INTERNAL_ERROR for unexpected failures', async () => {
    const { createDistribution } = await loadController();
    const service = {
        createDistribution: async () => {
            throw new Error('boom');
        },
    };
    const req: any = { body: {} };
    const res = makeRes();

    await createDistribution(() => service as any)(req, res as any);

    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error.code, 'INTERNAL_ERROR');
});

test('updateDistribution returns 404 when the distribution is missing', async () => {
    const { updateDistribution } = await loadController();
    const service = {
        updateDistribution: async () => {
            throw Object.assign(new Error('Distribution not found'), {
                code: 'DISTRIBUTION_NOT_FOUND',
            });
        },
    };
    const req: any = { params: { id: sampleDistribution.id }, body: {} };
    const res = makeRes();

    await updateDistribution(() => service as any)(req, res as any);

    assert.equal(res.statusCode, 404);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'DISTRIBUTION_NOT_FOUND');
});

test('updateDistribution returns 200 on success', async () => {
    const { updateDistribution } = await loadController();
    const service = {
        updateDistribution: async () => ({
            ...sampleDistribution,
            status: 'completed',
        }),
    };
    const req: any = { params: { id: sampleDistribution.id }, body: {} };
    const res = makeRes();

    await updateDistribution(() => service as any)(req, res as any);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.status, 'completed');
});

test('listDistributions returns 200 with a paginated payload', async () => {
    const { listDistributions } = await loadController();
    const service = {
        listDistributions: async () => ({ data: [sampleDistribution], meta: { page: 1, limit: 20, totalRows: 1, totalPages: 1 } }),
    };
    const req: any = { query: {} };
    const res = makeRes();

    await listDistributions(() => service as any)(req, res as any);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.data.length, 1);
    assert.equal(res.body.data.meta.totalRows, 1);
});

test('policyMiddleware returns a 400 validation error for an invalid create body', async () => {
    const { default: policyMiddleware } = await import(
        '../appMiddlewares/policy.middleware'
    );
    const { createDistributionSchema } = await import(
        '../components/v1/distribution/distribution.validation'
    );

    let nextCalled = false;
    const req: any = { body: { userAddress: 'invalid' } };
    const res = makeRes();
    const next = () => {
        nextCalled = true;
    };

    policyMiddleware(createDistributionSchema)(req, res as any, next);

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('getDistributionById returns a record, 404, or invalid id error', async () => {
    const { getDistributionById } = await loadController();
    const run = (value: unknown) => getDistributionById(() => ({
        getDistributionById: async () => value,
    }) as any);
    const found = makeRes();
    await run(sampleDistribution)({ params: { id: sampleDistribution.id } } as any, found as any);
    assert.equal(found.statusCode, 200);
    assert.equal(found.body.data.id, sampleDistribution.id);
    const missing = makeRes();
    await run(null)({ params: { id: sampleDistribution.id } } as any, missing as any);
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.body.error.code, 'DISTRIBUTION_NOT_FOUND');
    const invalid = makeRes();
    await run(null)({ params: { id: 'invalid' } } as any, invalid as any);
    assert.equal(invalid.statusCode, 400);
});

test('listDistributions validates and passes parsed query', async () => {
    const { listDistributions } = await loadController();
    let received: unknown;
    const handler = listDistributions(() => ({
        listDistributions: async (query: unknown) => { received = query; return {}; },
    }) as any);
    const res = makeRes();
    await handler({ query: { page: '2', limit: '10', status: 'completed' } } as any, res as any);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(received, { page: 2, limit: 10, status: 'completed' });
    const invalid = makeRes();
    await handler({ query: { status: 'unknown' } } as any, invalid as any);
    assert.equal(invalid.statusCode, 400);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
});

test('updateDistribution maps invalid transitions to 409', async () => {
    const { updateDistribution } = await loadController();
    const { InvalidDistributionTransitionError } = await import('../components/v1/distribution/distribution.service');
    const { DistributionStatus } = await import('../types/enums');
    const service = { updateDistribution: async () => {
        throw new InvalidDistributionTransitionError(DistributionStatus.COMPLETED, DistributionStatus.PENDING);
    } };
    const res = makeRes();
    await updateDistribution(() => service as any)(
        { params: { id: sampleDistribution.id }, body: { status: 'pending' } } as any, res as any
    );
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error.code, 'INVALID_DISTRIBUTION_TRANSITION');
});
