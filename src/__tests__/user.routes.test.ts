import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';

import appConfigs from '../config';
import userService from '../components/v1/user/user.services';
import userRoutes from '../components/v1/user/user.routes';

const makeApp = () => {
    const app = express();
    app.use(express.json());
    app.use('/users', userRoutes);
    return app;
};

const request = async (path: string, options: RequestInit = {}) => {
    const app = makeApp();
    const server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address() as { port: number };

    try {
        return await fetch(`http://127.0.0.1:${address.port}${path}`, options);
    } finally {
        server.close();
    }
};

const token = (claims: Record<string, unknown> = {}) =>
    jwt.sign({ sub: 'user-1', ...claims }, appConfigs.authConfig.jwtSecret);

test('GET /users/me returns 401 without authentication', async () => {
    const response = await request('/users/me');
    const payload = await response.json();

    assert.equal(response.status, 401);
    assert.equal(payload.error.code, 'AUTH_MISSING_TOKEN');
});

test('GET /users rejects authenticated non-admin users with 403', async () => {
    const response = await request('/users', {
        headers: { authorization: `Bearer ${token({ role: 'user' })}` },
    });
    const payload = await response.json();

    assert.equal(response.status, 403);
    assert.equal(payload.error.code, 'FORBIDDEN');
});

test('GET /users/me returns the authenticated profile', async () => {
    const original = userService.getProfile;
    userService.getProfile = async () =>
        ({
            id: 'user-1',
            username: 'profile_user',
            email: 'user@example.com',
            campaignCount: 2,
            createdAt: new Date(),
            updatedAt: new Date(),
            wallets: [],
        }) as any;

    try {
        const response = await request('/users/me', {
            headers: { authorization: `Bearer ${token()}` },
        });
        const payload = await response.json();

        assert.equal(response.status, 200);
        assert.equal(payload.success, true);
        assert.equal(payload.data.username, 'profile_user');
    } finally {
        userService.getProfile = original;
    }
});

test('PATCH /users/me validates the update body', async () => {
    const response = await request('/users/me', {
        method: 'PATCH',
        headers: {
            authorization: `Bearer ${token()}`,
            'content-type': 'application/json',
        },
        body: JSON.stringify({ email: 'not-allowed@example.com' }),
    });
    const payload = await response.json();

    assert.equal(response.status, 400);
    assert.equal(payload.error.code, 'VALIDATION_ERROR');
});

test('PATCH /users/me updates the authenticated username', async () => {
    const original = userService.updateProfile;
    let received: unknown;
    userService.updateProfile = async (_userId, input) => {
        received = input;
        return {
            id: 'user-1',
            username: input.username,
            email: 'user@example.com',
            campaignCount: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
        };
    };

    try {
        const response = await request('/users/me', {
            method: 'PATCH',
            headers: {
                authorization: `Bearer ${token()}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({ username: 'new_name' }),
        });
        const payload = await response.json();

        assert.equal(response.status, 200);
        assert.deepEqual(received, { username: 'new_name' });
        assert.equal(payload.data.username, 'new_name');
    } finally {
        userService.updateProfile = original;
    }
});
