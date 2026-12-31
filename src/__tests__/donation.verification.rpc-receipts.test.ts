import './helpers/testEnv';
import test from 'node:test';
import assert from 'node:assert/strict';
import { hash } from 'starknet';

import { DonationService } from '../components/v1/Donation/donation.service';
import type { DonationEntity } from '../components/v1/Donation/donation.entity';
import { DonationStatus } from '../types/enums';
import { StarknetRpcDonationVerifier } from '../components/v1/Donation/donation.verifier.starknet';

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
                repo.data.find((d) => Object.keys(where).every((k) => (d as any)[k] === where[k])) ?? null
            );
        },
        create(partial: Partial<T>) {
            return { ...partial } as T;
        },
        async save(entity: any) {
            if (entity.transactionHash) {
                const dup = repo.data.find((d: any) => d.transactionHash === entity.transactionHash && d.id !== entity.id);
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
            repo.data.push(e);
            return e;
        },
        createQueryBuilder() {
            return {
                select() { return this; }, addSelect() { return this; }, where() { return this; },
                andWhere() { return this; }, orderBy() { return this; }, skip() { return this; },
                take() { return this; }, async getCount() { return repo.data.length; },
                async getMany() { return repo.data; },
                async getRawOne() { return { totalDonations: '0', totalAmount: '0', totalUsdAmount: '0', uniqueDonors: '0' }; },
            };
        },
    };
    return repo;
};

const TRANSFER_SELECTOR = hash.getSelectorFromName('Transfer');

test('verifyDonation (Starknet RPC receipt mocked) transitions PENDING -> CONFIRMED for matching confirmed receipt', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save({
        id: 'don_1',
        campaignId: '0xcampaign1',
        donorAddress: '0x1111111111111111111111111111111111111111',
        tokenAddress: '0xtoken',
        tokenSymbol: 'USDC',
        tokenDecimals: 6,
        amount: '1000',
        transactionHash: '0xabc123',
        status: DonationStatus.PENDING,
        network: 'mainnet' as any,
    } as any);

    const provider = {
        async getTransactionReceipt() {
            return {
                execution_status: 'SUCCEEDED',
                finality_status: 'ACCEPTED_ON_L2',
                block_number: 321,
                block_timestamp: 1700000100,
                events: [
                    { from_address: '0xTOKEN', keys: [TRANSFER_SELECTOR, '0xSENDER', '0xCAMPAIGN1'], data: ['0x3e8', '0x0'] },
                ],
            };
        },
    } as any;
    const verifier = new StarknetRpcDonationVerifier({ rpcUrl: 'http://localhost:5050', provider });
    const service = new DonationService(repo as any, { findOne: async () => ({ campaignId: '0xcampaign1' }) } as any, verifier);

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.CONFIRMED);
    assert.equal(result.donation.blockNumber, '321');
    assert.ok(result.donation.confirmedAt);
});

test('verifyDonation (Starknet RPC receipt mocked) stays PENDING for pending receipt', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save({
        id: 'don_1',
        campaignId: '0xcampaign1',
        donorAddress: '0x1111111111111111111111111111111111111111',
        tokenAddress: '0xtoken',
        tokenSymbol: 'USDC',
        tokenDecimals: 6,
        amount: '1000',
        transactionHash: '0xabc123',
        status: DonationStatus.PENDING,
        network: 'mainnet' as any,
    } as any);

    const verifier = new StarknetRpcDonationVerifier({
        rpcUrl: 'http://localhost:5050',
        provider: { async getTransactionReceipt() { return { execution_status: '', finality_status: '' }; } } as any,
    });
    const service = new DonationService(repo as any, undefined, verifier);

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, false);
    assert.equal(result.donation.status, DonationStatus.PENDING);
});

test('verifyDonation (Starknet RPC receipt mocked) transitions to FAILED for reverted receipt', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save({
        id: 'don_1',
        campaignId: '0xcampaign1',
        donorAddress: '0x1111111111111111111111111111111111111111',
        tokenAddress: '0xtoken',
        tokenSymbol: 'USDC',
        tokenDecimals: 6,
        amount: '1000',
        transactionHash: '0xabc123',
        status: DonationStatus.PENDING,
        network: 'mainnet' as any,
    } as any);

    const verifier = new StarknetRpcDonationVerifier({
        rpcUrl: 'http://localhost:5050',
        provider: {
            async getTransactionReceipt() {
                return { execution_status: 'REVERTED', finality_status: 'ACCEPTED_ON_L2', block_number: 10 };
            },
        } as any,
    });
    const service = new DonationService(repo as any, undefined, verifier);

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
});

test('verifyDonation (Starknet RPC receipt mocked) transitions to FAILED on mismatched amount/recipient', async () => {
    const repo = makeRepo<DonationEntity>();
    await repo.save({
        id: 'don_1',
        campaignId: '0xcampaign1',
        donorAddress: '0x1111111111111111111111111111111111111111',
        tokenAddress: '0xtoken',
        tokenSymbol: 'USDC',
        tokenDecimals: 6,
        amount: '1000',
        transactionHash: '0xabc123',
        status: DonationStatus.PENDING,
        network: 'mainnet' as any,
    } as any);

    const verifier = new StarknetRpcDonationVerifier({
        rpcUrl: 'http://localhost:5050',
        provider: {
            async getTransactionReceipt() {
                return {
                    execution_status: 'SUCCEEDED',
                    finality_status: 'ACCEPTED_ON_L2',
                    block_number: 11,
                    events: [
                        // wrong recipient and wrong amount
                        { from_address: '0xTOKEN', keys: [TRANSFER_SELECTOR, '0xSENDER', '0xWRONG'], data: ['0x1', '0x0'] },
                    ],
                };
            },
        } as any,
    });
    const service = new DonationService(repo as any, { findOne: async () => ({ campaignId: '0xcampaign1' }) } as any, verifier);

    const result = await service.verifyDonation('don_1');
    assert.equal(result.updated, true);
    assert.equal(result.donation.status, DonationStatus.FAILED);
});
