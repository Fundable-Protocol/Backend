import test from 'node:test';
import assert from 'node:assert/strict';

import { DonationService, DonationVerificationError } from '../components/v1/Donation/donation.service';
import type { DonationEntity } from '../components/v1/Donation/donation.entity';
import type { DonationTxVerifier, DonationTxVerification } from '../components/v1/Donation/donation.verifier';
import { DonationStatus } from '../types/enums';

type Repo<T> = {
    data: T[];
    findOne: (_arg: any) => Promise<T | null>;
    create: (_partial: Partial<T>) => T;
    save: (_entity: any) => Promise<any>;
    createQueryBuilder: () => any;
};

const makeRepo = <T extends Record<string, any>>(): Repo<T> => {
    const repo: Repo<T> = {
        data: [],
        async findOne(arg: any) {
            const where = arg?.where ?? {};
            return (
                repo.data.find((d) =>
                    Object.keys(where).every((k) => (d as any)[k] === where[k])
                ) ?? null
            );
        },
        create(partial: Partial<T>) {
            return { ...partial } as T;
        },
        async save(entity: any) {
            // simulate unique constraint on transactionHash
            if (entity.transactionHash) {
                const dup = repo.data.find(
                    (d: any) =>
                        d.transactionHash === entity.transactionHash &&
                        d.id !== entity.id
                );
                if (dup) {
                    const err: any = new Error('duplicate key');
                    err.code = '23505';
                    throw err;
                }
            }
            const existingIdx = repo.data.findIndex((d: any) => d.id === entity.id);
            if (existingIdx >= 0) {
                repo.data[existingIdx] = { ...repo.data[existingIdx], ...entity };
                return repo.data[existingIdx];
            }
            const e = { id: entity.id ?? `don_${repo.data.length + 1}`, ...entity } as T;
            const e = { id: `don_${repo.data.length + 1}`, ...entity } as T;
            repo.data.push(e);
            return e;
        },
        createQueryBuilder() {
            return {
                select() { return this; },
                addSelect() { return this; },
                where() { return this; },
                andWhere() { return this; },
                orderBy() { return this; },
                skip() { return this; },
                take() { return this; },
                async getCount() { return repo.data.length; },
                async getMany() { return repo.data; },
                async getRawOne() { return { totalDonations: '0', totalAmount: '0', totalUsdAmount: '0', uniqueDonors: '0' }; },
            };
        },
    };
    return repo;
};

const makeCampaignRepo = (campaigns: any[]) => {
    return {
        data: campaigns,
        async findOne(arg: any) {
            const where = arg?.where ?? {};
            return campaigns.find((c) => Object.keys(where).every((k) => c[k] === where[k])) ?? null;
        },
    } as any;
};

const baseDonation = (overrides: Partial<DonationEntity> = {}): Partial<DonationEntity> => ({
    id: 'don_1',
    campaignId: '0xcampaign1',
    donorAddress: '0x1111111111111111111111111111111111111111',
    tokenAddress: '0xabc0000000000000000000000000000000000001',
    tokenSymbol: 'USDC',
    tokenDecimals: 6,
    amount: '1000',
    usdAmount: '0',
    gasFee: '0',
    transactionHash: '0xabc123',
    status: DonationStatus.PENDING,
    network: 'mainnet' as any,
    isAnonymous: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
});

const verifierReturning = (result: DonationTxVerification): DonationTxVerifier => ({
    async verifyTransaction() {
        return result;
    },
});

test('verifyDonation confirms a pending donation when on-chain tx is confirmed and matches', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation());
    const campaigns = makeCampaignRepo([{ campaignId: '0xcampaign1' }]);
    const service = new DonationService(
        repo as any,
        campaigns,
        verifierReturning({
            status: 'confirmed',
            blockNumber: '42',
            blockTimestamp: new Date('2026-01-02T00:00:00Z'),
            recipientAddress: '0xCAMPAIGN1',
            tokenAddress: '0xABC0000000000000000000000000000000000001',
            amount: '1000',
        })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.CONFIRMED);
    assert.equal(result.donation.blockNumber, '42');
    assert.ok(result.donation.confirmedAt instanceof Date);
    assert.equal(repo.data[0].status, DonationStatus.CONFIRMED);
});

test('verifyDonation is idempotent for already-confirmed donations', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation({ status: DonationStatus.CONFIRMED, confirmedAt: new Date('2026-01-03T00:00:00Z') }));
    let calls = 0;
    const service = new DonationService(repo as any, undefined, {
        async verifyTransaction() {
            calls++;
            return { status: 'confirmed' };
        },
    });

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, false);
    assert.equal(result.donation.status, DonationStatus.CONFIRMED);
    assert.equal(calls, 0); // no RPC call needed
});

test('verifyDonation keeps PENDING when on-chain tx is still pending', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation());
    const service = new DonationService(
        repo as any,
        undefined,
        verifierReturning({ status: 'pending' })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, false);
    assert.equal(result.donation.status, DonationStatus.PENDING);
    assert.equal(repo.data[0].status, DonationStatus.PENDING);
});

test('verifyDonation marks FAILED when on-chain tx failed', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation());
    const service = new DonationService(
        repo as any,
        undefined,
        verifierReturning({
            status: 'failed',
            failureReason: 'Reverted',
            blockNumber: '99',
        })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
    assert.equal(result.donation.blockNumber, '99');
    assert.equal(result.donation.confirmedAt, null);
});

test('verifyDonation marks FAILED on amount mismatch', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation({ amount: '1000' }));
    const campaigns = makeCampaignRepo([{ campaignId: '0xcampaign1' }]);
    const service = new DonationService(
        repo as any,
        campaigns,
        verifierReturning({
            status: 'confirmed',
            recipientAddress: '0xcampaign1',
            tokenAddress: '0xabc0000000000000000000000000000000000001',
            amount: '999', // mismatch
        })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
});

test('verifyDonation marks FAILED on recipient/campaign mismatch', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation({ campaignId: '0xcampaign1' }));
    const campaigns = makeCampaignRepo([{ campaignId: '0xcampaign1' }]);
    const service = new DonationService(
        repo as any,
        campaigns,
        verifierReturning({
            status: 'confirmed',
            recipientAddress: '0xothercampaign',
            tokenAddress: '0xabc0000000000000000000000000000000000001',
            amount: '1000',
        })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
});

test('verifyDonation marks FAILED on token mismatch', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation());
    const campaigns = makeCampaignRepo([{ campaignId: '0xcampaign1' }]);
    const service = new DonationService(
        repo as any,
        campaigns,
        verifierReturning({
            status: 'confirmed',
            recipientAddress: '0xcampaign1',
            tokenAddress: '0xdeadbeef00000000000000000000000000000000',
            amount: '1000',
        })
    );

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
});

test('verifyDonation prevents double-claiming the same transactionHash across donations', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation({ id: 'don_1', transactionHash: '0xabc123', status: DonationStatus.PENDING }));
    await repo.save(baseDonation({ id: 'don_2', transactionHash: null, status: DonationStatus.PENDING, campaignId: '0xcampaign1' }));

    const service = new DonationService(
        repo as any,
        undefined,
        verifierReturning({ status: 'confirmed', recipientAddress: '0xcampaign1', tokenAddress: '0xabc0000000000000000000000000000000000001', amount: '1000' })
    );

    await assert.rejects(
        () => service.verifyDonation('don_2', { transactionHash: '0xabc123' }),
        (err: any) => err instanceof DonationVerificationError && err.code === 'TX_HASH_ALREADY_CLAIMED'
    );
    // don_2 should remain pending and not have claimed the hash
    const don2 = repo.data.find((d: any) => d.id === 'don_2') as any;
    assert.equal(don2.status, DonationStatus.PENDING);
    assert.equal(don2.transactionHash, null);
});

test('verifyDonation rejects when no transaction hash is available', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation({ transactionHash: null }));
    const service = new DonationService(
        repo as any,
        undefined,
        verifierReturning({ status: 'confirmed' })
    );

    await assert.rejects(
        () => service.verifyDonation('don_1'),
        (err: any) => err instanceof DonationVerificationError && err.code === 'MISSING_TRANSACTION_HASH'
    );
});

test('verifyDonation rejects when verifier is not configured', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save(baseDonation());
    const service = new DonationService(repo as any);

    await assert.rejects(
        () => service.verifyDonation('don_1'),
        (err: any) => err instanceof DonationVerificationError && err.code === 'VERIFIER_NOT_CONFIGURED'
    );
});
