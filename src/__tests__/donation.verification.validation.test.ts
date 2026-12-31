import test from 'node:test';
import assert from 'node:assert/strict';

import { verifyDonationSchema } from '../components/v1/Donation/donation.validation';

test('verifyDonationSchema accepts empty body', () => {
    const result = verifyDonationSchema.parse({});
    assert.deepEqual(result, {});
});

test('verifyDonationSchema accepts a valid transactionHash', () => {
    const result = verifyDonationSchema.parse({ transactionHash: '0xabc123' });
    assert.equal(result.transactionHash, '0xabc123');
});

test('verifyDonationSchema rejects invalid transactionHash', () => {
    assert.throws(() => verifyDonationSchema.parse({ transactionHash: 'not-a-hash' }), /transactionHash/);
});

test('verifyDonationSchema rejects unknown fields', () => {
    assert.throws(() => verifyDonationSchema.parse({ foo: 'bar' }));
});
