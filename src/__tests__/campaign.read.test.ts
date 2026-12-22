import './helpers/testEnv';

// Use the mock Cairo client so no real chain connection is attempted.
process.env.CAIRO_MOCK = 'true';

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

import appConfigs from '../config';
import AppDataSource from '../config/persistence/data-source';
import campaignRoutes from '../components/v1/campaign/campaign.routes';
import {
    CampaignForbiddenError,
    CampaignNotFoundError,
    CampaignService,
} from '../components/v1/campaign/campaign.service';
import {
    listCampaignsQuerySchema,
    updateCampaignSchema,
} from '../components/v1/campaign/campaign.validation';

const TOKEN_A =
    '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7';
const TOKEN_B =
    '0x0000000000000000000000000000000000000000000000000000000000000abc';

// ---------------------------------------------------------------------------
// In-memory repositories
// ---------------------------------------------------------------------------

/** Translates a LIKE pattern (with `\` escapes) into a case-insensitive regex. */
const likeToRegex = (pattern: string) => {
    let out = '';
    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i] as string;
        if (ch === '\\') {
            out += (pattern[++i] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        } else if (ch === '%') {
            out += '.*';
        } else if (ch === '_') {
            out += '.';
        } else {
            out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${out}$`, 'is');
};

const matchesValue = (actual: unknown, expected: any): boolean => {
    if (expected && typeof expected === 'object' && 'type' in expected) {
        assert.equal(expected.type, 'ilike');
        return likeToRegex(String(expected.value)).test(String(actual ?? ''));
    }
    return actual === expected;
};

const matchesWhere = (row: any, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => matchesValue(row[k], v));

const makeCampaignRepo = (rows: any[]) => {
    const repo: any = {
        rows,
        async findOne({ where }: any) {
            return rows.find((r) => matchesWhere(r, where)) ?? null;
        },
        async findAndCount({ where, order, skip, take }: any) {
            const wheres = Array.isArray(where) ? where : [where];
            const filtered = rows.filter((r) =>
                wheres.some((w: any) => matchesWhere(r, w))
            );
            const sorted = [...filtered].sort((a, b) => {
                const byDate =
                    order.createdAt === 'DESC'
                        ? b.createdAt.getTime() - a.createdAt.getTime()
                        : a.createdAt.getTime() - b.createdAt.getTime();
                if (byDate !== 0) return byDate;
                return String(a.campaignId).localeCompare(String(b.campaignId));
            });
            return [sorted.slice(skip, skip + take), filtered.length];
        },
        async save(entity: any) {
            return entity;
        },
    };
    return repo;
};

const makeAuditRepo = () => {
    const rows: any[] = [];
    return {
        rows,
        create: (v: any) => ({ ...v }),
        async save(v: any) {
            rows.push(v);
            return v;
        },
    } as any;
};

const makeDonationRepo = (
    raw: { totalRaised: string; donorCount: string } | undefined
) => {
    const calls: Array<{ where: string[]; params: unknown[] }> = [];
    const repo: any = {
        calls,
        createQueryBuilder() {
            const qb: any = {
                select: () => qb,
                addSelect: () => qb,
                where(clause: string, params: unknown) {
                    calls.push({ where: [clause], params: [params] });
                    return qb;
                },
                andWhere(clause: string, params: unknown) {
                    calls[0]?.where.push(clause);
                    calls[0]?.params.push(params);
                    return qb;
                },
                getRawOne: async () => raw,
            };
            return qb;
        },
    };
    return repo;
};

const campaign = (overrides: Record<string, unknown> = {}) => ({
    campaignId: 'c1',
    userId: 'owner-1',
    campaignRef: 'REF01',
    targetAmount: '1000',
    donationToken: TOKEN_A,
    title: 'Clean water',
    transactionHash: '0xabc',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
});

// ---------------------------------------------------------------------------
// HTTP harness
// ---------------------------------------------------------------------------

const makeApp = (opts: {
    campaigns?: any[];
    donationRepo?: any;
    auditRepo?: any;
    initialized?: boolean;
}) => {
    const campaignRepo = makeCampaignRepo(opts.campaigns ?? []);
    const auditRepo = opts.auditRepo ?? makeAuditRepo();
    const donationRepo = opts.donationRepo ?? makeDonationRepo(undefined);

    (AppDataSource as any).isInitialized = opts.initialized ?? true;
    (AppDataSource as any).getRepository = (entity: any) => {
        const name = typeof entity === 'function' ? entity.name : String(entity);
        if (name === 'CampaignEntity') return campaignRepo;
        if (name === 'AuditLogEntity') return auditRepo;
        if (name === 'DonationEntity') return donationRepo;
        return {};
    };

    const app = express();
    app.use(express.json());
    app.use('/campaigns', campaignRoutes);
    return { app, campaignRepo, auditRepo, donationRepo };
};

const call = async (
    app: express.Express,
    path: string,
    init?: RequestInit & { token?: string }
) => {
    const server = app.listen(0);
    await new Promise<void>((r) => server.once('listening', () => r()));
    const { port } = server.address() as AddressInfo;
    try {
        const headers: Record<string, string> = {
            'content-type': 'application/json',
            ...(init?.token ? { authorization: `Bearer ${init.token}` } : {}),
        };
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
            ...init,
            headers,
        });
        return { status: res.status, body: (await res.json()) as any };
    } finally {
        await new Promise<void>((r) => server.close(() => r()));
    }
};

const tokenFor = (sub: string, role?: string) =>
    jwt.sign({ sub, role }, appConfigs.authConfig.jwtSecret);

// ---------------------------------------------------------------------------
// GET /campaigns
// ---------------------------------------------------------------------------

test('GET /campaigns returns an empty page when there are no campaigns', async () => {
    const { app } = makeApp({});
    const { status, body } = await call(app, '/campaigns');

    assert.equal(status, 200);
    assert.deepEqual(body.data.data, []);
    assert.deepEqual(body.data.meta, {
        page: 1,
        limit: 20,
        totalRows: 0,
        totalPages: 0,
    });
});

test('GET /campaigns is public and paginates with deterministic ordering', async () => {
    const same = new Date('2026-02-01T00:00:00.000Z');
    const campaigns = [
        campaign({ campaignId: 'c-old', campaignRef: 'OLD01', createdAt: new Date('2026-01-01') }),
        campaign({ campaignId: 'c-b', campaignRef: 'B0001', createdAt: same }),
        campaign({ campaignId: 'c-a', campaignRef: 'A0001', createdAt: same }),
        campaign({ campaignId: 'c-new', campaignRef: 'NEW01', createdAt: new Date('2026-03-01') }),
        campaign({ campaignId: 'c-c', campaignRef: 'C0001', createdAt: same }),
    ];
    const { app } = makeApp({ campaigns });

    const page1 = await call(app, '/campaigns?page=1&limit=2');
    const page2 = await call(app, '/campaigns?page=2&limit=2');
    const page3 = await call(app, '/campaigns?page=3&limit=2');

    const ids = (r: any) => r.body.data.data.map((c: any) => c.campaign_id);
    // newest first; ties on created_at broken by campaign_id ascending
    assert.deepEqual(ids(page1), ['c-new', 'c-a']);
    assert.deepEqual(ids(page2), ['c-b', 'c-c']);
    assert.deepEqual(ids(page3), ['c-old']);
    assert.deepEqual(page1.body.data.meta, {
        page: 1,
        limit: 2,
        totalRows: 5,
        totalPages: 3,
    });

    // a page past the end is empty, not an error
    const beyond = await call(app, '/campaigns?page=9&limit=2');
    assert.equal(beyond.status, 200);
    assert.deepEqual(beyond.body.data.data, []);
});

test('GET /campaigns filters by user_id and donation_token', async () => {
    const { app } = makeApp({
        campaigns: [
            campaign({ campaignId: 'c1', userId: 'u1', donationToken: TOKEN_A }),
            campaign({ campaignId: 'c2', userId: 'u2', donationToken: TOKEN_B }),
            campaign({ campaignId: 'c3', userId: 'u1', donationToken: TOKEN_B }),
        ],
    });

    const byUser = await call(app, '/campaigns?user_id=u1');
    assert.deepEqual(
        byUser.body.data.data.map((c: any) => c.campaign_id).sort(),
        ['c1', 'c3']
    );

    const byToken = await call(
        app,
        `/campaigns?donation_token=${TOKEN_B.toUpperCase().replace('0X', '0x')}`
    );
    assert.deepEqual(
        byToken.body.data.data.map((c: any) => c.campaign_id).sort(),
        ['c2', 'c3']
    );

    const both = await call(app, `/campaigns?user_id=u1&donation_token=${TOKEN_B}`);
    assert.deepEqual(
        both.body.data.data.map((c: any) => c.campaign_id),
        ['c3']
    );
});

test('GET /campaigns search matches title or ref, case-insensitively and literally', async () => {
    const { app } = makeApp({
        campaigns: [
            campaign({ campaignId: 'c1', title: 'Clean Water Fund', campaignRef: 'AAAAA' }),
            campaign({ campaignId: 'c2', title: 'Schools', campaignRef: 'WATER' }),
            campaign({ campaignId: 'c3', title: '100% funded', campaignRef: 'BBBBB' }),
            campaign({ campaignId: 'c4', title: 'Unrelated', campaignRef: 'CCCCC' }),
        ],
    });

    const water = await call(app, '/campaigns?search=water');
    assert.deepEqual(
        water.body.data.data.map((c: any) => c.campaign_id).sort(),
        ['c1', 'c2']
    );

    // "%" must be matched literally, not as a wildcard
    const percent = await call(app, '/campaigns?search=%25');
    assert.deepEqual(
        percent.body.data.data.map((c: any) => c.campaign_id),
        ['c3']
    );

    const none = await call(app, '/campaigns?search=zzzz');
    assert.deepEqual(none.body.data.data, []);
});

test('GET /campaigns rejects invalid query parameters', async () => {
    const { app } = makeApp({});
    for (const qs of [
        'page=0',
        'limit=0',
        'limit=101',
        'page=abc',
        'donation_token=not-an-address',
    ]) {
        const { status, body } = await call(app, `/campaigns?${qs}`);
        assert.equal(status, 400, qs);
        assert.equal(body.error.code, 'VALIDATION_ERROR');
    }
});

test('GET /campaigns returns 500 DB_NOT_READY before the database is ready', async () => {
    const { app } = makeApp({ initialized: false });
    const { status, body } = await call(app, '/campaigns');
    assert.equal(status, 500);
    assert.equal(body.error.code, 'DB_NOT_READY');
});

// ---------------------------------------------------------------------------
// GET /campaigns/:id
// ---------------------------------------------------------------------------

test('GET /campaigns/:id returns details with aggregated confirmed donations', async () => {
    const donationRepo = makeDonationRepo({
        totalRaised: '125.500000000000000000000000000000',
        donorCount: '3',
    });
    const { app } = makeApp({ campaigns: [campaign()], donationRepo });

    const { status, body } = await call(app, '/campaigns/c1');

    assert.equal(status, 200);
    assert.equal(body.data.campaign_id, 'c1');
    assert.equal(body.data.title, 'Clean water');
    assert.equal(body.data.totalRaised, '125.5');
    assert.equal(body.data.donorCount, 3);
    // only confirmed donations for this campaign are aggregated
    assert.deepEqual(donationRepo.calls[0].params, [
        { campaignId: 'c1' },
        { status: 'confirmed' },
    ]);
});

test('GET /campaigns/:id reports zero totals when nothing was donated', async () => {
    const { app } = makeApp({
        campaigns: [campaign()],
        donationRepo: makeDonationRepo(undefined),
    });
    const { body } = await call(app, '/campaigns/c1');
    assert.equal(body.data.totalRaised, '0');
    assert.equal(body.data.donorCount, 0);
});

test('GET /campaigns/:id returns 404 for an unknown campaign', async () => {
    const { app } = makeApp({ campaigns: [campaign()] });
    const { status, body } = await call(app, '/campaigns/missing');
    assert.equal(status, 404);
    assert.equal(body.error.code, 'CAMPAIGN_NOT_FOUND');
});

// ---------------------------------------------------------------------------
// PATCH /campaigns/:id
// ---------------------------------------------------------------------------

const patch = (
    app: express.Express,
    id: string,
    body: unknown,
    token?: string
) =>
    call(app, `/campaigns/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
        token,
    });

test('PATCH /campaigns/:id requires authentication', async () => {
    const { app } = makeApp({ campaigns: [campaign()] });
    const { status, body } = await patch(app, 'c1', { title: 'New' });
    assert.equal(status, 401);
    assert.equal(body.error.code, 'AUTH_MISSING_TOKEN');
});

test('PATCH /campaigns/:id lets the owner update the title and writes an audit log', async () => {
    const { app, campaignRepo, auditRepo } = makeApp({ campaigns: [campaign()] });

    const { status, body } = await patch(
        app,
        'c1',
        { title: '  Better title  ' },
        tokenFor('owner-1')
    );

    assert.equal(status, 200);
    assert.equal(body.data.title, 'Better title');
    assert.equal(campaignRepo.rows[0].title, 'Better title');

    assert.equal(auditRepo.rows.length, 1);
    assert.deepEqual(auditRepo.rows[0], {
        userId: 'owner-1',
        action: 'campaign.update',
        entity: 'campaign',
        entityId: 'c1',
        details: {
            changes: { title: { from: 'Clean water', to: 'Better title' } },
            actor: 'owner',
        },
    });
});

test('PATCH /campaigns/:id rejects non-owners with 403 and writes no audit log', async () => {
    const { app, campaignRepo, auditRepo } = makeApp({ campaigns: [campaign()] });

    const { status, body } = await patch(
        app,
        'c1',
        { title: 'Hijacked' },
        tokenFor('someone-else')
    );

    assert.equal(status, 403);
    assert.equal(body.error.code, 'FORBIDDEN');
    assert.equal(campaignRepo.rows[0].title, 'Clean water');
    assert.equal(auditRepo.rows.length, 0);
});

test('PATCH /campaigns/:id allows admins and records the admin actor', async () => {
    const { app, auditRepo } = makeApp({ campaigns: [campaign()] });

    const { status } = await patch(
        app,
        'c1',
        { title: 'Moderated' },
        tokenFor('admin-1', 'admin')
    );

    assert.equal(status, 200);
    assert.equal(auditRepo.rows[0].userId, 'admin-1');
    assert.equal(auditRepo.rows[0].details.actor, 'admin');
});

test('PATCH /campaigns/:id returns 404 for an unknown campaign', async () => {
    const { app } = makeApp({ campaigns: [campaign()] });
    const { status, body } = await patch(app, 'nope', { title: 'x' }, tokenFor('owner-1'));
    assert.equal(status, 404);
    assert.equal(body.error.code, 'CAMPAIGN_NOT_FOUND');
});

test('PATCH /campaigns/:id validates the body and refuses on-chain fields', async () => {
    const { app, auditRepo } = makeApp({ campaigns: [campaign()] });
    const token = tokenFor('owner-1');

    for (const bad of [
        {},
        { target_amount: '5' },
        { title: 'ok', target_amount: '5' },
        { title: 'x'.repeat(256) },
        { title: 42 },
    ]) {
        const { status, body } = await patch(app, 'c1', bad, token);
        assert.equal(status, 400, JSON.stringify(bad));
        assert.equal(body.error.code, 'VALIDATION_ERROR');
    }
    assert.equal(auditRepo.rows.length, 0);
});

test('PATCH /campaigns/:id can clear the title, and is a no-op when unchanged', async () => {
    const { app, campaignRepo, auditRepo } = makeApp({ campaigns: [campaign()] });
    const token = tokenFor('owner-1');

    const same = await patch(app, 'c1', { title: 'Clean water' }, token);
    assert.equal(same.status, 200);
    assert.equal(auditRepo.rows.length, 0, 'unchanged title is not audited');

    const cleared = await patch(app, 'c1', { title: '   ' }, token);
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.title, null);
    assert.equal(campaignRepo.rows[0].title, null);
    assert.deepEqual(auditRepo.rows[0].details.changes.title, {
        from: 'Clean water',
        to: null,
    });
});

// ---------------------------------------------------------------------------
// Service + validation edges
// ---------------------------------------------------------------------------

test('CampaignService.getDonationStats needs a donation repository', async () => {
    const service = new CampaignService(
        makeCampaignRepo([campaign()]),
        makeAuditRepo(),
        {} as any,
        {} as any,
        {} as any
    );
    await assert.rejects(service.getCampaign('c1'), /Donation repository/);
});

test('CampaignService errors carry stable codes', async () => {
    const service = new CampaignService(
        makeCampaignRepo([campaign()]),
        makeAuditRepo(),
        {} as any,
        {} as any,
        {} as any
    );
    await assert.rejects(
        service.updateCampaign({
            campaignId: 'zzz',
            actorId: 'owner-1',
            actorIsAdmin: false,
            title: 'x',
        }),
        CampaignNotFoundError
    );
    await assert.rejects(
        service.updateCampaign({
            campaignId: 'c1',
            actorId: 'other',
            actorIsAdmin: false,
            title: 'x',
        }),
        CampaignForbiddenError
    );
});

test('list query schema applies defaults and coerces numbers', () => {
    const parsed = listCampaignsQuerySchema.parse({ page: '2', limit: '50' });
    assert.equal(parsed.page, 2);
    assert.equal(parsed.limit, 50);
    assert.deepEqual(listCampaignsQuerySchema.parse({}), { page: 1, limit: 20 });
    assert.equal(
        updateCampaignSchema.safeParse({ title: null }).success,
        true
    );
});
