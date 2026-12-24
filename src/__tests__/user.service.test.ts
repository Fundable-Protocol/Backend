import assert from 'node:assert/strict';
import test from 'node:test';

import { UserService, serializeUser } from '../components/v1/user/user.service';
import type UserEntity from '../components/v1/user/user.entity';
import type WalletEntity from '../components/v1/wallet/wallet.entity';

const user = (overrides: Partial<UserEntity> = {}) =>
    ({
        id: 'user-1',
        username: 'old_name',
        email: 'user@example.com',
        campaignCount: 3,
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-02'),
        passwordHash: 'must-not-leak',
        ...overrides,
    }) as unknown as UserEntity;

const wallet = (overrides: Partial<WalletEntity> = {}) =>
    ({
        id: 'wallet-1',
        address: '0x123',
        network: 'mainnet',
        chainId: '1',
        chainName: 'Ethereum',
        balance: '100',
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-02'),
        ...overrides,
    }) as unknown as WalletEntity;

test('serializeUser only returns public profile fields', () => {
    const serialized = serializeUser(user());

    assert.deepEqual(serialized, {
        id: 'user-1',
        username: 'old_name',
        email: 'user@example.com',
        campaignCount: 3,
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-02'),
    });
    assert.equal('passwordHash' in serialized, false);
});

test('UserService returns only the wallet linked by the authenticated address', async () => {
    const service = new UserService(
        {
            findOne: async () => user(),
        } as any,
        {
            find: async ({ where }: any) => [wallet({ address: where.address })],
        } as any
    );

    const profile = await service.getProfile('user-1', '0x123');

    assert.equal(profile.wallets.length, 1);
    assert.equal(profile.wallets[0].address, '0x123');
    assert.equal('balance' in profile.wallets[0], false);
});

test('UserService updates username without allowing other fields', async () => {
    const updates: unknown[] = [];
    const repository = {
        update: async (_where: unknown, values: unknown) => updates.push(values),
        findOne: async () => user({ username: 'new_name' }),
    };
    const service = new UserService(repository as any, {} as any);

    const result = await service.updateProfile('user-1', { username: 'new_name' });

    assert.deepEqual(updates, [{ username: 'new_name' }]);
    assert.equal(result.username, 'new_name');
});

test('UserService maps duplicate usernames to USERNAME_TAKEN', async () => {
    const service = new UserService(
        {
            update: async () => {
                throw Object.assign(new Error('duplicate'), {
                    name: 'QueryFailedError',
                    code: '23505',
                });
            },
        } as any,
        {} as any
    );

    await assert.rejects(
        service.updateProfile('user-1', { username: 'taken_name' }),
        (error: any) => error.code === 'USERNAME_TAKEN'
    );
});

test('UserService calculates admin pagination from page and limit', async () => {
    let options: any;
    const service = new UserService(
        {
            findAndCount: async (query: unknown) => {
                options = query;
                return [[user()], 21];
            },
        } as any,
        {} as any
    );

    const result = await service.listUsers({ page: 3, limit: 10 });

    assert.equal(options.skip, 20);
    assert.equal(options.take, 10);
    assert.equal(result.meta.totalPages, 3);
    assert.equal(result.data[0].username, 'old_name');
});
