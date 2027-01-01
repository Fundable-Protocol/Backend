import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createDistributionSchema,
    updateDistributionSchema,
    updateDistributionParamsSchema,
} from '../components/v1/distribution/distribution.validation';
import { DistributionType, DistributionStatus, Network } from '../types/enums';

const validAddress = '0x1234567890abcdef1234567890abcdef12345678';
const validTokenAddress = '0xabcdef1234567890abcdef1234567890abcdef12';

const baseCreate = {
    userAddress: validAddress,
    tokenAddress: validTokenAddress,
    tokenSymbol: 'USDC',
    tokenDecimals: 6,
    totalAmount: '1000',
    feeAmount: '10',
    totalRecipients: 5,
    distributionType: DistributionType.AIRDROP,
};

test('createDistributionSchema accepts a valid payload', () => {
    const result = createDistributionSchema.parse(baseCreate);
    assert.equal(result.userAddress, validAddress);
    assert.equal(result.distributionType, DistributionType.AIRDROP);
});

test('createDistributionSchema accepts optional fields', () => {
    const result = createDistributionSchema.parse({
        ...baseCreate,
        usdRate: '1.5',
        chainName: 'ethereum',
        network: Network.TESTNET,
        metadata: { note: 'q3 rewards' },
    });
    assert.equal(result.usdRate, '1.5');
    assert.equal(result.network, Network.TESTNET);
    assert.deepEqual(result.metadata, { note: 'q3 rewards' });
});

test('createDistributionSchema rejects invalid Ethereum addresses', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, userAddress: 'invalid' }),
        /userAddress/
    );
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, tokenAddress: 'invalid' }),
        /tokenAddress/
    );
});

test('createDistributionSchema rejects invalid decimal strings', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, totalAmount: 'abc' }),
        /totalAmount/
    );
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, feeAmount: 'xyz' }),
        /feeAmount/
    );
});

test('createDistributionSchema rejects out-of-range tokenDecimals', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, tokenDecimals: -1 }),
        /tokenDecimals/
    );
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, tokenDecimals: 31 }),
        /tokenDecimals/
    );
});

test('createDistributionSchema rejects non-positive totalRecipients', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseCreate, totalRecipients: 0 }),
        /totalRecipients/
    );
});

test('createDistributionSchema rejects an invalid distributionType', () => {
    assert.throws(
        () =>
            createDistributionSchema.parse({
                ...baseCreate,
                distributionType: 'not_a_type',
            }),
        /distributionType/
    );
});

test('updateDistributionSchema accepts a partial payload with status', () => {
    const result = updateDistributionSchema.parse({
        status: DistributionStatus.COMPLETED,
    });
    assert.equal(result.status, DistributionStatus.COMPLETED);
});

test('updateDistributionSchema rejects an invalid status', () => {
    assert.throws(
        () => updateDistributionSchema.parse({ status: 'bogus' }),
        /status/
    );
});

test('updateDistributionParamsSchema validates UUID format', () => {
    assert.throws(
        () => updateDistributionParamsSchema.parse({ id: 'not-a-uuid' }),
        /uuid/
    );
    assert.doesNotThrow(() =>
        updateDistributionParamsSchema.parse({
            id: '550e8400-e29b-41d4-a716-446655440000',
        })
    );
});

test('list query validates filters and pagination', async () => {
    const { listDistributionsQuerySchema: schema } = await import('../components/v1/distribution/distribution.validation');
    assert.deepEqual(schema.parse({}), { page: 1, limit: 20 });
    assert.deepEqual(schema.parse({ page: '2', limit: '500', status: 'completed' }), {
        page: 2, limit: 100, status: DistributionStatus.COMPLETED,
    });
    for (const query of [
        { page: '0' }, { page: '1.5' }, { limit: 'Infinity' }, { page: '99999999999999999' },
        { status: 'unknown' }, { network: 'unknown' }, { distributionType: 'unknown' },
        { userAddress: 'invalid' }, { page: ['1', '2'] },
    ]) assert.equal(schema.safeParse(query).success, false);
// --- Stellar (#159) -------------------------------------------------------
//
// Network enum has no Stellar-specific values yet, so `mainnet`/`testnet`
// are the Stellar networks in these tests and the EVM networks
// (polygon/bsc/arbitrum/optimism) keep the strict 0x rules.

const stellarAccount = 'GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H';
const stellarContract = 'CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ';
const stellarMuxed =
    'MABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGBAEAQCAIBAEARVVC';
const stellarTxHash = 'a3f1c9d4b2e8470f1c6d5a9b8e7f4a2c3d1b0e9f8a7c6d5e4f3a2b1c0d9e8f7a';

const baseStellarCreate = {
    ...baseCreate,
    userAddress: stellarAccount,
    tokenAddress: stellarContract,
    network: Network.TESTNET,
};

test('createDistributionSchema accepts a Stellar G/C payload', () => {
    const result = createDistributionSchema.parse({
        ...baseStellarCreate,
        transactionHash: stellarTxHash,
    });

    assert.equal(result.userAddress, stellarAccount);
    assert.equal(result.tokenAddress, stellarContract);
    assert.equal(result.transactionHash, stellarTxHash);
});

test('createDistributionSchema accepts a Stellar contract owner on mainnet', () => {
    const result = createDistributionSchema.parse({
        ...baseStellarCreate,
        userAddress: stellarContract,
        network: Network.MAINNET,
    });

    assert.equal(result.userAddress, stellarContract);
});

test('createDistributionSchema rejects a malformed Stellar address', () => {
    // last character altered: the StrKey checksum no longer matches
    const corrupted = stellarAccount.slice(0, -1) + 'A';
    assert.throws(
        () => createDistributionSchema.parse({ ...baseStellarCreate, userAddress: corrupted }),
        /userAddress/
    );
    assert.throws(
        () => createDistributionSchema.parse({ ...baseStellarCreate, tokenAddress: corrupted }),
        /tokenAddress/
    );
    assert.throws(
        () => createDistributionSchema.parse({ ...baseStellarCreate, userAddress: 'GABC123' }),
        /Stellar/
    );
});

test('createDistributionSchema rejects a Stellar account as tokenAddress', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseStellarCreate, tokenAddress: stellarAccount }),
        /contract ID/
    );
});

test('createDistributionSchema rejects a muxed account as userAddress', () => {
    assert.throws(
        () => createDistributionSchema.parse({ ...baseStellarCreate, userAddress: stellarMuxed }),
        /userAddress/
    );
});

test('EVM-only networks keep the strict Ethereum rule', () => {
    assert.throws(
        () =>
            createDistributionSchema.parse({
                ...baseStellarCreate,
                network: Network.POLYGON,
            }),
        /Ethereum/
    );
});

test('accepts either transaction hash format per network', () => {
    assert.doesNotThrow(() =>
        createDistributionSchema.parse({
            ...baseStellarCreate,
            transactionHash: stellarTxHash,
        })
    );
    assert.doesNotThrow(() =>
        createDistributionSchema.parse({
            ...baseCreate,
            network: Network.POLYGON,
            transactionHash: '0x' + stellarTxHash,
        })
    );
    assert.throws(
        () =>
            createDistributionSchema.parse({
                ...baseCreate,
                network: Network.POLYGON,
                transactionHash: stellarTxHash,
            }),
        /transactionHash/
    );
    assert.throws(
        () =>
            createDistributionSchema.parse({
                ...baseStellarCreate,
                transactionHash: '0x1234',
            }),
        /transactionHash/
    );
});

test('updateDistributionSchema accepts a partial Stellar payload', () => {
    const result = updateDistributionSchema.parse({
        userAddress: stellarAccount,
        network: Network.TESTNET,
    });

    assert.equal(result.userAddress, stellarAccount);
    assert.equal(result.tokenAddress, undefined);
});

test('updateDistributionSchema rejects a malformed Stellar token address', () => {
    assert.throws(
        () =>
            updateDistributionSchema.parse({
                tokenAddress: 'Cnotacontract',
                network: Network.TESTNET,
            }),
        /tokenAddress/
    );
});
