import './helpers/testEnv';

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { Keypair } from '@stellar/stellar-sdk';
import type { AddressInfo } from 'node:net';

import appConfigs from '../config';
import { requireJwtAuthApi } from '../appMiddlewares/jwtAuth.api';
import { createAuthRouter } from '../components/v1/auth/auth.routes';
import {
    AuthService,
    WALLET_NONCE_TTL_MS,
    type WalletNonceRecord,
    type WalletNonceStore,
} from '../components/v1/auth/auth.service';
import {
    VerifierUnavailableError,
    createStarknetSignatureVerifier,
    verifyStellarSignature,
    type WalletSignatureVerifier,
} from '../components/v1/auth/walletVerifier';
import type { IRequest } from '../types/global';

const STARKNET_ADDRESS =
    '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7';

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

const makeRepo = <T extends Record<string, any>>() => {
    const rows: T[] = [];
    const matches = (row: T, where: Record<string, unknown>) =>
        Object.entries(where).every(([k, v]) => (row as any)[k] === v);
    const repo: any = {
        rows,
        async findOne({ where }: { where: Record<string, unknown> }) {
            return rows.find((r) => matches(r, where)) ?? null;
        },
        create(partial: Partial<T>) {
            return { ...partial } as T;
        },
        async save(entity: any) {
            if (!rows.includes(entity)) rows.push(entity);
            return entity;
        },
    };
    return repo;
};

const makeNonceStore = () => {
    const records = new Map<string, WalletNonceRecord & { used: boolean }>();
    const store: WalletNonceStore & { records: typeof records } = {
        records,
        async create(record) {
            records.set(record.nonce, { ...record, used: false });
        },
        async consume(nonce, address, now) {
            const rec = records.get(nonce);
            if (
                !rec ||
                rec.used ||
                rec.address !== address ||
                rec.expiresAt.getTime() <= now.getTime()
            ) {
                return null;
            }
            rec.used = true;
            return rec;
        },
    };
    return store;
};

const acceptAll: WalletSignatureVerifier = async () => true;

const makeService = (
    opts: {
        verifier?: WalletSignatureVerifier;
        now?: () => Date;
    } = {}
) => {
    const users = makeRepo<any>();
    const wallets = makeRepo<any>();
    const nonces = makeNonceStore();
    const service = new AuthService(
        users,
        wallets,
        nonces,
        opts.verifier ?? acceptAll,
        opts.now
    );
    return { service, users, wallets, nonces };
};

const startApp = async (service: AuthService, limits?: any) => {
    const app = express();
    app.use(express.json());
    app.use('/auth', createAuthRouter({ resolve: () => service, limits }));
    app.get('/protected', requireJwtAuthApi, (req, res) => {
        res.json({ auth: (req as IRequest).auth });
    });
    const server = app.listen(0);
    await new Promise<void>((r) => server.once('listening', () => r()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const post = async (path: string, body: unknown) => {
        const res = await fetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        return { status: res.status, body: (await res.json()) as any };
    };
    const close = () =>
        new Promise<void>((r, j) => server.close((e) => (e ? j(e) : r())));
    return { base, post, close };
};

// ---------------------------------------------------------------------------
// Email / password
// ---------------------------------------------------------------------------

test('register stores a bcrypt hash, never the plaintext password', async () => {
    const { service, users } = makeService();
    const result = await service.register({
        email: 'alice@example.com',
        password: 'correct horse battery',
    });

    assert.equal(result.user.email, 'alice@example.com');
    assert.equal(result.user.role, 'user');
    assert.equal(result.user.username, 'alice');
    assert.equal(users.rows.length, 1);
    assert.match(users.rows[0].passwordHash, /^\$2[aby]\$/);
    assert.ok(!JSON.stringify(result).includes(users.rows[0].passwordHash));
});

test('register rejects a duplicate email with 409', async () => {
    const { service } = makeService();
    await service.register({ email: 'a@example.com', password: 'password123' });
    await assert.rejects(
        service.register({ email: 'a@example.com', password: 'password123' }),
        (e: any) => e.code === 'EMAIL_ALREADY_REGISTERED' && e.status === 409
    );
});

test('login succeeds with the right password and fails otherwise', async () => {
    const { service } = makeService();
    await service.register({ email: 'a@example.com', password: 'password123' });

    const ok = await service.login({
        email: 'a@example.com',
        password: 'password123',
    });
    assert.ok(ok.token);

    await assert.rejects(
        service.login({ email: 'a@example.com', password: 'wrong-password' }),
        (e: any) => e.code === 'INVALID_CREDENTIALS' && e.status === 401
    );
    await assert.rejects(
        service.login({ email: 'nobody@example.com', password: 'password123' }),
        (e: any) => e.code === 'INVALID_CREDENTIALS'
    );
});

test('wallet-only accounts cannot log in with a password', async () => {
    const { service, users } = makeService();
    users.rows.push({ id: 'u1', email: 'w@example.com', passwordHash: null });
    await assert.rejects(
        service.login({ email: 'w@example.com', password: 'password123' }),
        (e: any) => e.code === 'INVALID_CREDENTIALS'
    );
});

test('issued JWT carries sub, email, walletAddress and role claims', async () => {
    const { service, wallets } = makeService();
    const registered = await service.register({
        email: 'a@example.com',
        password: 'password123',
    });
    const claims = jwt.verify(
        registered.token,
        appConfigs.authConfig.jwtSecret
    ) as any;
    assert.equal(claims.sub, registered.user.id);
    assert.equal(claims.email, 'a@example.com');
    assert.equal(claims.role, 'user');
    assert.equal(claims.walletAddress, undefined);
    assert.ok(claims.exp > claims.iat);

    wallets.rows.push({ userId: registered.user.id, address: STARKNET_ADDRESS });
    const loggedIn = await service.login({
        email: 'a@example.com',
        password: 'password123',
    });
    const loginClaims = jwt.verify(
        loggedIn.token,
        appConfigs.authConfig.jwtSecret
    ) as any;
    assert.equal(loginClaims.walletAddress, STARKNET_ADDRESS);
});

// ---------------------------------------------------------------------------
// HTTP: register -> login -> requireJwtAuthApi, validation, rate limiting
// ---------------------------------------------------------------------------

test('POST /auth register + login yield a token accepted by requireJwtAuthApi', async () => {
    const { service } = makeService();
    const app = await startApp(service);
    try {
        const reg = await app.post('/auth/register', {
            email: 'Bob@Example.com',
            password: 'password123',
        });
        assert.equal(reg.status, 201);
        assert.equal(reg.body.success, true);
        assert.equal(reg.body.data.user.email, 'bob@example.com');

        const login = await app.post('/auth/login', {
            email: 'bob@example.com',
            password: 'password123',
        });
        assert.equal(login.status, 200);

        const res = await fetch(`${app.base}/protected`, {
            headers: { authorization: `Bearer ${login.body.data.token}` },
        });
        const body = (await res.json()) as any;
        assert.equal(res.status, 200);
        assert.equal(body.auth.userId, login.body.data.user.id);
        assert.equal(body.auth.email, 'bob@example.com');
    } finally {
        await app.close();
    }
});

test('POST /auth validates input and maps service errors', async () => {
    const { service } = makeService();
    const app = await startApp(service);
    try {
        const short = await app.post('/auth/register', {
            email: 'a@example.com',
            password: 'short',
        });
        assert.equal(short.status, 400);
        assert.equal(short.body.error.code, 'VALIDATION_ERROR');

        const badEmail = await app.post('/auth/login', {
            email: 'not-an-email',
            password: 'x',
        });
        assert.equal(badEmail.status, 400);

        const bad = await app.post('/auth/login', {
            email: 'a@example.com',
            password: 'password123',
        });
        assert.equal(bad.status, 401);
        assert.equal(bad.body.error.code, 'INVALID_CREDENTIALS');

        await app.post('/auth/register', {
            email: 'a@example.com',
            password: 'password123',
        });
        const dup = await app.post('/auth/register', {
            email: 'a@example.com',
            password: 'password123',
        });
        assert.equal(dup.status, 409);
    } finally {
        await app.close();
    }
});

test('credential endpoints are rate limited per IP', async () => {
    const { service } = makeService();
    const app = await startApp(service, { credentials: 3 });
    try {
        for (let i = 0; i < 3; i++) {
            const res = await app.post('/auth/login', {
                email: 'a@example.com',
                password: 'password123',
            });
            assert.equal(res.status, 401);
        }
        const limited = await app.post('/auth/login', {
            email: 'a@example.com',
            password: 'password123',
        });
        assert.equal(limited.status, 429);
        assert.equal(limited.body.error.code, 'RATE_LIMITED');

        // register shares the same credentials limiter
        const alsoLimited = await app.post('/auth/register', {
            email: 'b@example.com',
            password: 'password123',
        });
        assert.equal(alsoLimited.status, 429);
    } finally {
        await app.close();
    }
});

test('wallet endpoints are rate limited per IP', async () => {
    const { service } = makeService();
    const app = await startApp(service, { challenge: 2 });
    try {
        for (let i = 0; i < 2; i++) {
            const res = await app.post('/auth/wallet-nonce', {
                address: STARKNET_ADDRESS,
            });
            assert.equal(res.status, 200);
        }
        const limited = await app.post('/auth/wallet-nonce', {
            address: STARKNET_ADDRESS,
        });
        assert.equal(limited.status, 429);
    } finally {
        await app.close();
    }
});

// ---------------------------------------------------------------------------
// Wallet nonce challenge
// ---------------------------------------------------------------------------

test('wallet-nonce returns a challenge that expires in 5 minutes', async () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const { service, nonces } = makeService({ now: () => now });
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);

    assert.equal(
        challenge.expiresAt.getTime() - now.getTime(),
        WALLET_NONCE_TTL_MS
    );
    assert.equal(WALLET_NONCE_TTL_MS, 5 * 60 * 1000);
    assert.match(challenge.nonce, /^[0-9a-f]{32}$/);
    assert.ok(challenge.message.includes(challenge.nonce));
    assert.ok(challenge.typedData, 'StarkNet challenges include typed data');
    assert.equal(nonces.records.size, 1);
});

test('wallet-nonce for a Stellar address has no typed data', async () => {
    const { service } = makeService();
    const challenge = await service.createWalletChallenge(
        Keypair.random().publicKey()
    );
    assert.equal(challenge.typedData, undefined);
});

test('wallet-verify creates a user + wallet on first login and reuses them after', async () => {
    const { service, users, wallets } = makeService();

    const c1 = await service.createWalletChallenge(STARKNET_ADDRESS);
    const first = await service.verifyWallet({
        address: STARKNET_ADDRESS,
        nonce: c1.nonce,
        signature: ['0x1', '0x2'],
    });
    assert.equal(first.user.wallet_address, STARKNET_ADDRESS);
    assert.equal(first.user.email, null);
    assert.equal(users.rows.length, 1);
    assert.equal(wallets.rows.length, 1);
    assert.equal(wallets.rows[0].userId, first.user.id);

    const claims = jwt.verify(
        first.token,
        appConfigs.authConfig.jwtSecret
    ) as any;
    assert.equal(claims.walletAddress, STARKNET_ADDRESS);
    assert.equal(claims.role, 'user');

    const c2 = await service.createWalletChallenge(STARKNET_ADDRESS);
    const second = await service.verifyWallet({
        address: STARKNET_ADDRESS,
        nonce: c2.nonce,
        signature: ['0x1', '0x2'],
    });
    assert.equal(second.user.id, first.user.id);
    assert.equal(users.rows.length, 1);
});

test('a wallet challenge cannot be replayed', async () => {
    const { service } = makeService();
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);
    const input = {
        address: STARKNET_ADDRESS,
        nonce: challenge.nonce,
        signature: ['0x1', '0x2'],
    };

    await service.verifyWallet(input);
    await assert.rejects(
        service.verifyWallet(input),
        (e: any) => e.code === 'NONCE_INVALID' && e.status === 401
    );
});

test('a wallet challenge is spent even when the signature is wrong', async () => {
    const { service } = makeService({ verifier: async () => false });
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);
    const input = {
        address: STARKNET_ADDRESS,
        nonce: challenge.nonce,
        signature: ['0x1', '0x2'],
    };

    await assert.rejects(
        service.verifyWallet(input),
        (e: any) => e.code === 'SIGNATURE_INVALID'
    );
    await assert.rejects(
        service.verifyWallet(input),
        (e: any) => e.code === 'NONCE_INVALID'
    );
});

test('a wallet challenge expires after 5 minutes', async () => {
    let clock = new Date('2026-01-01T00:00:00.000Z');
    const { service } = makeService({ now: () => clock });
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);

    clock = new Date(clock.getTime() + WALLET_NONCE_TTL_MS + 1);
    await assert.rejects(
        service.verifyWallet({
            address: STARKNET_ADDRESS,
            nonce: challenge.nonce,
            signature: ['0x1', '0x2'],
        }),
        (e: any) => e.code === 'NONCE_INVALID'
    );
});

test('a wallet challenge only works for the address it was issued to', async () => {
    const { service } = makeService();
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);
    await assert.rejects(
        service.verifyWallet({
            address: Keypair.random().publicKey(),
            nonce: challenge.nonce,
            signature: 'a'.repeat(128),
        }),
        (e: any) => e.code === 'NONCE_INVALID'
    );
});

test('wallet-verify reports 503 when the verifier is unavailable', async () => {
    const { service } = makeService({
        verifier: async () => {
            throw new VerifierUnavailableError('not configured');
        },
    });
    const challenge = await service.createWalletChallenge(STARKNET_ADDRESS);
    await assert.rejects(
        service.verifyWallet({
            address: STARKNET_ADDRESS,
            nonce: challenge.nonce,
            signature: ['0x1', '0x2'],
        }),
        (e: any) => e.code === 'VERIFIER_UNAVAILABLE' && e.status === 503
    );
});

test('end-to-end Stellar wallet login over HTTP with a real ed25519 signature', async () => {
    const keypair = Keypair.random();
    const address = keypair.publicKey();
    const { service } = makeService({ verifier: verifyStellarSignature });
    const app = await startApp(service);
    try {
        const nonce = await app.post('/auth/wallet-nonce', { address });
        assert.equal(nonce.status, 200);
        const { message } = nonce.body.data;

        const signature = keypair
            .sign(Buffer.from(message, 'utf8'))
            .toString('hex');
        const verified = await app.post('/auth/wallet-verify', {
            address,
            nonce: nonce.body.data.nonce,
            signature,
        });
        assert.equal(verified.status, 200);
        assert.equal(verified.body.data.user.wallet_address, address);

        const replay = await app.post('/auth/wallet-verify', {
            address,
            nonce: nonce.body.data.nonce,
            signature,
        });
        assert.equal(replay.status, 401);
        assert.equal(replay.body.error.code, 'NONCE_INVALID');

        const forgedNonce = await app.post('/auth/wallet-nonce', { address });
        const forged = await app.post('/auth/wallet-verify', {
            address,
            nonce: forgedNonce.body.data.nonce,
            signature: Keypair.random()
                .sign(Buffer.from(forgedNonce.body.data.message, 'utf8'))
                .toString('hex'),
        });
        assert.equal(forged.status, 401);
        assert.equal(forged.body.error.code, 'SIGNATURE_INVALID');
    } finally {
        await app.close();
    }
});

// ---------------------------------------------------------------------------
// Signature verifiers
// ---------------------------------------------------------------------------

test('verifyStellarSignature accepts hex and base64 signatures and rejects garbage', async () => {
    const keypair = Keypair.random();
    const address = keypair.publicKey();
    const message = 'hello';
    const sig = keypair.sign(Buffer.from(message));
    const args = { nonce: 'n', expiresAt: new Date() };

    assert.equal(
        await verifyStellarSignature({
            ...args,
            address,
            message,
            signature: sig.toString('hex'),
        }),
        true
    );
    assert.equal(
        await verifyStellarSignature({
            ...args,
            address,
            message,
            signature: sig.toString('base64'),
        }),
        true
    );
    assert.equal(
        await verifyStellarSignature({
            ...args,
            address,
            message: 'tampered',
            signature: sig.toString('hex'),
        }),
        false
    );
    assert.equal(
        await verifyStellarSignature({
            ...args,
            address,
            message,
            signature: 'not-a-signature',
        }),
        false
    );
    assert.equal(
        await verifyStellarSignature({
            ...args,
            address,
            message,
            signature: ['a', 'b'],
        }),
        false
    );
});

test('StarkNet verifier delegates to the provider and fails closed without one', async () => {
    const args = {
        address: STARKNET_ADDRESS,
        message: 'm',
        nonce: '0'.repeat(31) + '1',
        expiresAt: new Date(),
        signature: ['0x1', '0x2'],
    };

    const calls: unknown[][] = [];
    const ok = createStarknetSignatureVerifier(() => ({
        verifyMessageInStarknet: async (...a: unknown[]) => {
            calls.push(a);
            return true;
        },
    }) as any);
    assert.equal(await ok(args), true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.[1], ['0x1', '0x2']);
    assert.equal(calls[0]?.[2], STARKNET_ADDRESS);

    const throwing = createStarknetSignatureVerifier(() => ({
        verifyMessageInStarknet: async () => {
            throw new Error('rpc down');
        },
    }) as any);
    assert.equal(await throwing(args), false);

    const missing = createStarknetSignatureVerifier(() => null);
    await assert.rejects(missing(args), VerifierUnavailableError);
});
