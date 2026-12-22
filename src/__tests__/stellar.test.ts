import test from 'node:test';
import assert from 'node:assert/strict';
import { StrKey } from '@stellar/stellar-sdk';

import {
    stellarAccountId,
    stellarAddress,
    stellarContractId,
    stellarMuxedAddress,
    stellarTxHash,
} from '../utils/stellar';

const VALID_ACCOUNT_ID = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const VALID_CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 2));
const VALID_MUXED_ADDRESS = StrKey.encodeMed25519PublicKey(Buffer.alloc(40, 3));
const VALID_SECRET_SEED = StrKey.encodeEd25519SecretSeed(Buffer.alloc(32, 4));

const corruptChecksum = (value: string): string => {
    const last = value[value.length - 1];
    const replacement = last === 'A' ? 'B' : 'A';
    return `${value.slice(0, -1)}${replacement}`;
};

const VALID_TX_HASH_LOWER = 'a'.repeat(64);
const VALID_TX_HASH_UPPER = 'F'.repeat(64);
const VALID_TX_HASH_MIXED =
    '0123456789abcdefABCDEF0123456789abcdefABCDEF0123456789abcdef0123';

test('stellarAccountId accepts valid G... addresses and rejects invalid fixtures', () => {
    assert.equal(stellarAccountId.safeParse(VALID_ACCOUNT_ID).success, true);

    const invalidCases = [
        corruptChecksum(VALID_ACCOUNT_ID), // bad checksum
        VALID_CONTRACT_ID, // wrong prefix (C...)
        VALID_MUXED_ADDRESS, // wrong prefix (M...)
        VALID_SECRET_SEED, // secret seed (S...)
        VALID_ACCOUNT_ID.slice(0, -1), // too short
        `${VALID_ACCOUNT_ID}A`, // too long
        '', // empty
        '0x1234567890abcdef1234567890abcdef12345678', // Ethereum address
        ` ${VALID_ACCOUNT_ID} `, // surrounding whitespace
    ];

    for (const input of invalidCases) {
        assert.equal(
            stellarAccountId.safeParse(input).success,
            false,
            `Expected stellarAccountId to reject: ${input}`
        );
    }
});

test('stellarContractId accepts valid C... addresses and rejects invalid fixtures', () => {
    assert.equal(stellarContractId.safeParse(VALID_CONTRACT_ID).success, true);

    const invalidCases = [
        corruptChecksum(VALID_CONTRACT_ID), // bad checksum
        VALID_ACCOUNT_ID, // wrong prefix (G...)
        VALID_MUXED_ADDRESS, // wrong prefix (M...)
        VALID_SECRET_SEED, // secret seed (S...)
        VALID_CONTRACT_ID.slice(0, -1), // too short
        `${VALID_CONTRACT_ID}A`, // too long
        '',
        '0x1234567890abcdef1234567890abcdef12345678',
    ];

    for (const input of invalidCases) {
        assert.equal(
            stellarContractId.safeParse(input).success,
            false,
            `Expected stellarContractId to reject: ${input}`
        );
    }
});

test('stellarMuxedAddress accepts valid M... addresses and rejects invalid fixtures', () => {
    assert.equal(
        stellarMuxedAddress.safeParse(VALID_MUXED_ADDRESS).success,
        true
    );

    const invalidCases = [
        corruptChecksum(VALID_MUXED_ADDRESS), // bad checksum
        VALID_ACCOUNT_ID, // wrong prefix (G...)
        VALID_CONTRACT_ID, // wrong prefix (C...)
        VALID_SECRET_SEED, // secret seed (S...)
        VALID_MUXED_ADDRESS.slice(0, -1), // too short
        `${VALID_MUXED_ADDRESS}A`, // too long
        '',
        '0x1234567890abcdef1234567890abcdef12345678',
    ];

    for (const input of invalidCases) {
        assert.equal(
            stellarMuxedAddress.safeParse(input).success,
            false,
            `Expected stellarMuxedAddress to reject: ${input}`
        );
    }
});

test('stellarAddress accepts G..., C..., and M... addresses and rejects invalid fixtures', () => {
    assert.equal(stellarAddress.safeParse(VALID_ACCOUNT_ID).success, true);
    assert.equal(stellarAddress.safeParse(VALID_CONTRACT_ID).success, true);
    assert.equal(stellarAddress.safeParse(VALID_MUXED_ADDRESS).success, true);

    const invalidCases = [
        corruptChecksum(VALID_ACCOUNT_ID),
        corruptChecksum(VALID_CONTRACT_ID),
        corruptChecksum(VALID_MUXED_ADDRESS),
        VALID_SECRET_SEED, // secret seed (S...)
        VALID_ACCOUNT_ID.slice(0, -1),
        `${VALID_CONTRACT_ID}A`,
        '',
        '0x1234567890abcdef1234567890abcdef12345678',
    ];

    for (const input of invalidCases) {
        assert.equal(
            stellarAddress.safeParse(input).success,
            false,
            `Expected stellarAddress to reject: ${input}`
        );
    }
});

test('secret seeds (S...) are never accepted by any validator', () => {
    const validators = [
        stellarAccountId,
        stellarContractId,
        stellarMuxedAddress,
        stellarAddress,
        stellarTxHash,
    ];

    for (const validator of validators) {
        assert.equal(validator.safeParse(VALID_SECRET_SEED).success, false);
    }
});

test('stellarTxHash accepts 64-char hex strings without 0x and rejects invalid fixtures', () => {
    assert.equal(stellarTxHash.safeParse(VALID_TX_HASH_LOWER).success, true);
    assert.equal(stellarTxHash.safeParse(VALID_TX_HASH_UPPER).success, true);
    assert.equal(stellarTxHash.safeParse(VALID_TX_HASH_MIXED).success, true);

    const invalidCases = [
        `0x${VALID_TX_HASH_LOWER}`, // 0x prefix
        `0X${VALID_TX_HASH_LOWER}`, // 0X prefix
        'a'.repeat(63), // too short
        'a'.repeat(65), // too long
        'g'.repeat(64), // non-hex
        '',
        VALID_ACCOUNT_ID,
        VALID_SECRET_SEED,
    ];

    for (const input of invalidCases) {
        assert.equal(
            stellarTxHash.safeParse(input).success,
            false,
            `Expected stellarTxHash to reject: ${input}`
        );
    }
});
