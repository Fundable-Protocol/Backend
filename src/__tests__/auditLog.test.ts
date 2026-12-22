import './helpers/testEnv';

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

import appConfigs from '../config';
import AppDataSource from '../config/persistence/data-source';
import auditLogRoutes from '../components/v1/audit/auditLog.routes';
import {
    AuditLogService,
    recordAudit,
    type AuditEntry,
} from '../components/v1/audit/auditLog.service';
import { listAuditLogsQuerySchema } from '../components/v1/audit/auditLog.validation';
import { DistributionService } from '../components/v1/distribution/distribution.service';
import { DistributionStatus } from '../types/enums';

// ---------------------------------------------------------------------------
// Doubles
// ---------------------------------------------------------------------------

type Op = { type: string; value: any };

const matches = (actual: any, expected: any): boolean => {
    if (expected && typeof expected === 'object' && 'type' in expected) {
        const op = expected as Op;
        const t = (actual as Date).getTime();
        if (op.type === 'between') {
            return t >= op.value[0].getTime() && t <= op.value[1].getTime();
        }
        if (op.type === 'moreThanOrEqual') return t >= op.value.getTime();
        if (op.type === 'lessThanOrEqual') return t <= op.value.getTime();
        throw new Error(`unsupported operator ${op.type}`);
    }
    return actual === expected;
};

const makeAuditRepo = (seed: any[] = []) => {
    const rows = [...seed];
    const repo: any = {
        rows,
        create: (v: any) => ({
            auditId: `a${rows.length + 1}`,
            createdAt: new Date(),
            ...v,
        }),
        async save(v: any) {
            rows.push(v);
            return v;
        },
        async findAndCount({ where, order, skip, take }: any) {
            const filtered = rows.filter((r) =>
                Object.entries(where).every(([k, v]) => matches(r[k], v))
            );
            assert.deepEqual(order, { createdAt: 'DESC', auditId: 'ASC' });
            const sorted = [...filtered].sort(
                (a, b) =>
                    b.createdAt.getTime() - a.createdAt.getTime() ||
                    a.auditId.localeCompare(b.auditId)
            );
            return [sorted.slice(skip, skip + take), filtered.length];
        },
    };
    return repo;
};

const log = (id: string, over: Record<string, unknown> = {}) => ({
    auditId: id,
    userId: 'u1',
    action: 'campaign.create',
    entity: 'campaign',
    entityId: 'c1',
    details: { k: 'v' },
    createdAt: new Date('2026-01-10T00:00:00.000Z'),
    ...over,
});

const SEED = [
    log('a1', { createdAt: new Date('2026-01-01T00:00:00Z') }),
    log('a2', {
        userId: 'u2',
        entity: 'role',
        action: 'role.update',
        createdAt: new Date('2026-01-05T00:00:00Z'),
    }),
    log('a3', {
        entity: 'distribution',
        action: 'distribution.create',
        createdAt: new Date('2026-01-10T00:00:00Z'),
    }),
    log('a4', {
        entity: 'distribution',
        action: 'distribution.update',
        createdAt: new Date('2026-01-10T00:00:00Z'),
    }),
];

const query = (over: Record<string, unknown> = {}) =>
    listAuditLogsQuerySchema.parse(over);

// ---------------------------------------------------------------------------
// Query service
// ---------------------------------------------------------------------------

test('query returns everything newest first with a stable tiebreak', async () => {
    const service = new AuditLogService(makeAuditRepo(SEED));
    const result = await service.query(query());
    assert.deepEqual(
        result.items.map((i: any) => i.auditId),
        ['a3', 'a4', 'a2', 'a1']
    );
    assert.equal(result.total, 4);
    assert.equal(result.totalPages, 1);
});

test('query filters by actor, entity and action', async () => {
    const service = new AuditLogService(makeAuditRepo(SEED));
    const ids = async (q: Record<string, unknown>) =>
        (await service.query(query(q))).items.map((i: any) => i.auditId);

    assert.deepEqual(await ids({ userId: 'u2' }), ['a2']);
    assert.deepEqual(await ids({ entity: 'distribution' }), ['a3', 'a4']);
    assert.deepEqual(await ids({ action: 'distribution.update' }), ['a4']);
    assert.deepEqual(
        await ids({ userId: 'u1', entity: 'distribution', action: 'distribution.create' }),
        ['a3']
    );
    assert.deepEqual(await ids({ userId: 'nobody' }), []);
});

test('query filters by date range (inclusive, open-ended on either side)', async () => {
    const service = new AuditLogService(makeAuditRepo(SEED));
    const ids = async (q: Record<string, unknown>) =>
        (await service.query(query(q))).items.map((i: any) => i.auditId);

    assert.deepEqual(
        await ids({ from: '2026-01-02T00:00:00Z', to: '2026-01-06T00:00:00Z' }),
        ['a2']
    );
    assert.deepEqual(await ids({ from: '2026-01-10T00:00:00Z' }), ['a3', 'a4']);
    assert.deepEqual(await ids({ to: '2026-01-01T00:00:00Z' }), ['a1']);
});

test('query paginates', async () => {
    const service = new AuditLogService(makeAuditRepo(SEED));
    const p2 = await service.query(query({ page: 2, limit: 3 }));
    assert.deepEqual(
        p2.items.map((i: any) => i.auditId),
        ['a1']
    );
    assert.equal(p2.totalPages, 2);
});

test('query schema rejects bad ranges and limits', () => {
    for (const bad of [
        { from: 'not-a-date' },
        { from: '2026-02-01', to: '2026-01-01' },
        { limit: 101 },
        { page: 0 },
    ]) {
        assert.equal(
            listAuditLogsQuerySchema.safeParse(bad).success,
            false,
            JSON.stringify(bad)
        );
    }
});

test('record persists a structured entry', async () => {
    const repo = makeAuditRepo();
    await new AuditLogService(repo).record({
        userId: 'u1',
        action: 'role.create',
        entity: 'role',
        entityId: '7',
        details: { name: 'ops' },
    });
    assert.equal(repo.rows.length, 1);
    assert.deepEqual(
        {
            userId: repo.rows[0].userId,
            action: repo.rows[0].action,
            entity: repo.rows[0].entity,
            entityId: repo.rows[0].entityId,
            details: repo.rows[0].details,
        },
        {
            userId: 'u1',
            action: 'role.create',
            entity: 'role',
            entityId: '7',
            details: { name: 'ops' },
        }
    );
});

test('recordAudit attributes the entry to the caller and is skipped without a database', async () => {
    const repo = makeAuditRepo();
    (AppDataSource as any).isInitialized = false;
    await recordAudit(
        { auth: { userId: 'admin-1' } },
        { action: 'role.delete', entity: 'role', entityId: '1' }
    );
    assert.equal(repo.rows.length, 0);

    (AppDataSource as any).isInitialized = true;
    (AppDataSource as any).getRepository = () => repo;
    await recordAudit(
        { auth: { userId: 'admin-1' } },
        { action: 'role.delete', entity: 'role', entityId: '1' }
    );
    await recordAudit({}, { action: 'role.delete', entity: 'role', entityId: '2' });
    assert.equal(repo.rows[0].userId, 'admin-1');
    assert.equal(repo.rows[1].userId, 'system');
});

// ---------------------------------------------------------------------------
// HTTP: GET /audit-logs is admin only
// ---------------------------------------------------------------------------

const call = async (path: string, token?: string) => {
    const repo = makeAuditRepo(SEED);
    (AppDataSource as any).isInitialized = true;
    (AppDataSource as any).getRepository = () => repo;

    const app = express();
    app.use('/audit-logs', auditLogRoutes);
    const server = app.listen(0);
    await new Promise<void>((r) => server.once('listening', () => r()));
    const { port } = server.address() as AddressInfo;
    try {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
            headers: token ? { authorization: `Bearer ${token}` } : {},
        });
        return { status: res.status, body: (await res.json()) as any };
    } finally {
        await new Promise<void>((r) => server.close(() => r()));
    }
};

const token = (role?: string) =>
    jwt.sign({ sub: 'someone', role }, appConfigs.authConfig.jwtSecret);

test('GET /audit-logs requires authentication', async () => {
    const { status, body } = await call('/audit-logs');
    assert.equal(status, 401);
    assert.equal(body.error.code, 'AUTH_MISSING_TOKEN');
});

test('GET /audit-logs returns 403 for non-admin users', async () => {
    for (const role of [undefined, 'user']) {
        const { status, body } = await call('/audit-logs', token(role));
        assert.equal(status, 403);
        assert.equal(body.error.code, 'FORBIDDEN');
    }
});

test('GET /audit-logs lets admins filter and paginate', async () => {
    for (const role of ['admin', 'super-admin']) {
        const { status, body } = await call(
            '/audit-logs?entity=distribution&limit=1&page=2',
            token(role)
        );
        assert.equal(status, 200);
        assert.deepEqual(
            body.data.data.map((l: any) => l.audit_id),
            ['a4']
        );
        assert.deepEqual(body.data.meta, {
            page: 2,
            limit: 1,
            totalRows: 2,
            totalPages: 2,
        });
        assert.equal(body.data.data[0].entity_id, 'c1');
    }
});

test('GET /audit-logs validates query parameters', async () => {
    const { status, body } = await call('/audit-logs?limit=500', token('admin'));
    assert.equal(status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
});

// ---------------------------------------------------------------------------
// Audit writes from distribution mutations
// ---------------------------------------------------------------------------

const makeDistributionRepo = () => {
    const row: any = {
        id: 'd1',
        userAddress: '0xuser',
        tokenAddress: '0xtoken',
        tokenSymbol: 'USDC',
        tokenDecimals: 6,
        totalAmount: '100',
        feeAmount: '1',
        usdRate: '1',
        totalUsdAmount: '100',
        totalRecipients: 2,
        distributionType: 'bulk_transfer',
        chainName: 'starknet',
        status: DistributionStatus.PENDING,
        network: 'mainnet',
        createdAt: new Date(),
        metadata: null,
    };
    return {
        row,
        create: (v: any) => ({ ...row, ...v }),
        async save(v: any) {
            Object.assign(row, v);
            return row;
        },
        async findOne() {
            return row;
        },
    } as any;
};

const recorder = () => {
    const entries: AuditEntry[] = [];
    return { entries, async record(e: AuditEntry) { entries.push(e); } };
};

test('creating a distribution records an audit entry for the actor', async () => {
    const audit = recorder();
    const service = new DistributionService(makeDistributionRepo(), audit);

    await service.createDistribution(
        {
            userAddress: '0xuser',
            tokenAddress: '0xtoken',
            tokenSymbol: 'USDC',
            tokenDecimals: 6,
            totalAmount: '100',
            feeAmount: '1',
            usdRate: '1',
            totalRecipients: 2,
            distributionType: 'bulk_transfer',
            chainName: 'starknet',
            network: 'mainnet',
        } as any,
        'user-9'
    );

    assert.equal(audit.entries.length, 1);
    assert.equal(audit.entries[0]?.userId, 'user-9');
    assert.equal(audit.entries[0]?.action, 'distribution.create');
    assert.equal(audit.entries[0]?.entity, 'distribution');
    assert.equal(audit.entries[0]?.entityId, 'd1');
});

test('updating a distribution records the changed fields only', async () => {
    const audit = recorder();
    const service = new DistributionService(makeDistributionRepo(), audit);

    await service.updateDistribution(
        'd1',
        { status: DistributionStatus.PROCESSING } as any,
        'admin-1'
    );

    assert.equal(audit.entries.length, 1);
    assert.equal(audit.entries[0]?.action, 'distribution.update');
    assert.equal(audit.entries[0]?.userId, 'admin-1');
    assert.deepEqual(audit.entries[0]?.details, {
        changes: {
            status: {
                from: DistributionStatus.PENDING,
                to: DistributionStatus.PROCESSING,
            },
        },
    });

    // a no-op update is not audited
    await service.updateDistribution(
        'd1',
        { status: DistributionStatus.PROCESSING } as any,
        'admin-1'
    );
    assert.equal(audit.entries.length, 1);
});

test('distribution service still works without an audit recorder', async () => {
    const service = new DistributionService(makeDistributionRepo());
    const updated = await service.updateDistribution('d1', {
        status: DistributionStatus.FAILED,
    } as any);
    assert.equal(updated.status, DistributionStatus.FAILED);
});
