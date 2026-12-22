import test from 'node:test';
import assert from 'node:assert/strict';
import { hash } from 'starknet';

import { StarknetRpcDonationVerifier } from '../components/v1/Donation/donation.verifier.starknet';

const TRANSFER_SELECTOR = hash.getSelectorFromName('Transfer');

const makeVerifier = (receipt: any) => {
    const provider = {
        async getTransactionReceipt() {
            return receipt;
        },
    } as any;
    return new StarknetRpcDonationVerifier({ rpcUrl: 'http://localhost:5050', provider });
};

test('StarknetRpcDonationVerifier returns pending when receipt is not found', async () => {
    const provider = {
        async getTransactionReceipt() {
            throw new Error('Transaction receipt not found');
        },
    } as any;
    const verifier = new StarknetRpcDonationVerifier({ rpcUrl: 'http://localhost:5050', provider });
    const result = await verifier.verifyTransaction({ transactionHash: '0x1', network: 'mainnet' });
    assert.equal(result.status, 'pending');
});

test('StarknetRpcDonationVerifier returns pending for not-yet-finalized receipt', async () => {
    const verifier = makeVerifier({
        execution_status: '',
        finality_status: '',
        status: '',
    });
    const result = await verifier.verifyTransaction({ transactionHash: '0x1', network: 'mainnet' });
    assert.equal(result.status, 'pending');
});

test('StarknetRpcDonationVerifier returns confirmed with transfer details for successful receipt', async () => {
    const verifier = makeVerifier({
        execution_status: 'SUCCEEDED',
        finality_status: 'ACCEPTED_ON_L2',
        block_number: 123,
        block_timestamp: 1700000000,
        events: [
            {
                from_address: '0xTOKEN',
                keys: [TRANSFER_SELECTOR, '0xSENDER', '0xRECIPIENT'],
                data: ['0x3e8', '0x0'], // 1000
            },
        ],
    });

    const result = await verifier.verifyTransaction({ transactionHash: '0xabc', network: 'mainnet' });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.blockNumber, '123');
    assert.ok(result.blockTimestamp instanceof Date);
    assert.equal(result.tokenAddress?.toLowerCase(), '0xtoken');
    assert.equal(result.recipientAddress?.toLowerCase(), '0xrecipient');
    assert.equal(result.amount, '1000');
});

test('StarknetRpcDonationVerifier returns failed for reverted receipt', async () => {
    const verifier = makeVerifier({
        execution_status: 'REVERTED',
        finality_status: 'ACCEPTED_ON_L2',
        block_number: 55,
        block_timestamp: 1700000001,
        events: [],
    });

    const result = await verifier.verifyTransaction({ transactionHash: '0xabc', network: 'mainnet' });
    assert.equal(result.status, 'failed');
    assert.equal(result.blockNumber, '55');
    assert.match(result.failureReason ?? '', /REVERTED|revert|fail/i);
});

test('StarknetRpcDonationVerifier returns failed when confirmed receipt has no transfer event', async () => {
    const verifier = makeVerifier({
        execution_status: 'SUCCEEDED',
        finality_status: 'ACCEPTED_ON_L2',
        block_number: 77,
        events: [{ from_address: '0xOTHER', keys: ['0xdead'], data: [] }],
    });

    const result = await verifier.verifyTransaction({ transactionHash: '0xabc', network: 'mainnet' });
    assert.equal(result.status, 'failed');
    assert.match(result.failureReason ?? '', /Transfer/);
});

test('StarknetRpcDonationVerifier parses u256 amount (low+high)', async () => {
    const low = 1n;
    const high = 2n;
    const expected = (low + (high << 128n)).toString();
    const verifier = makeVerifier({
        execution_status: 'SUCCEEDED',
        finality_status: 'ACCEPTED_ON_L2',
        block_number: 1,
        events: [
            {
                from_address: '0xTOKEN',
                keys: [TRANSFER_SELECTOR, '0xSENDER', '0xRECIPIENT'],
                data: ['0x1', '0x2'],
            },
        ],
    });

    const result = await verifier.verifyTransaction({ transactionHash: '0xabc', network: 'mainnet' });
    assert.equal(result.status, 'confirmed');
    assert.equal(result.amount, expected);
});
