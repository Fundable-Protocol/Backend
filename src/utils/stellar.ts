import { MuxedAccount, StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

export interface NormalizedStellarAddress {
    accountId: string;
    muxedId?: string;
}

/** Normalize classic and muxed Stellar StrKeys to a base account and optional ID. */
export function normalizeStellarAddress(address: string): NormalizedStellarAddress {
    if (typeof address !== 'string' || !address.trim())
        throw new Error('A Stellar address is required');
    const value = address.trim();
    if (StrKey.isValidEd25519PublicKey(value)) return { accountId: value };
    try {
        const muxed = MuxedAccount.fromAddress(value, '0');
        return { accountId: muxed.baseAccount().accountId(), muxedId: muxed.id() };
    } catch {
        throw new Error('Invalid Stellar account or muxed account address');
    }
}

/**
 * Shared Stellar StrKey validators.
 *
 * Stellar encodes public keys, contract IDs and muxed accounts with StrKey:
 * a version byte, the 32-byte key and a 2-byte CRC16-XModem checksum, all
 * base32 (RFC 4648, no padding) encoded.
 *
 * A prefix regex is not enough: the checksum has to be verified or a typo
 * passes validation and only fails on-chain. The StrKey checks below verify
 * the checksum without relying on the SDK.
 *
 * Versions handled:
 * - `6 << 3`  -> `G...` ed25519 public key (account)
 * - `12 << 3` -> `M...` muxed account (G address + 64-bit multiplex ID)
 * - `2 << 3`  -> `C...` contract ID (SAC / SEP-41 token contracts)
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const ED25519_PUBLIC_KEY_VERSION = 6 << 3;
const MED25519_PUBLIC_KEY_VERSION = 12 << 3;
const CONTRACT_VERSION = 2 << 3;

/** 64 hex characters, with or without the `0x` prefix used by EVM clients. */
const TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;

function base32Decode(input: string): Buffer | null {
    if (input.length === 0) return null;

    const bytes: number[] = [];
    let bits = 0;
    let buffer = 0;

    for (const char of input) {
        const index = BASE32_ALPHABET.indexOf(char);
        if (index === -1) return null;

        buffer = (buffer << 5) | index;
        bits += 5;

        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >>> bits) & 0xff);
        }
    }

    // Leftover bits must be zero padding, otherwise the value is malformed.
    if (bits >= 5) return null;
    if ((buffer & ((1 << bits) - 1)) !== 0) return null;

    return Buffer.from(bytes);
}

function crc16XModem(bytes: Buffer): number {
    let crc = 0x0000;

    for (let index = 0; index < bytes.length; index += 1) {
        crc ^= bytes[index]! << 8;

        for (let bit = 0; bit < 8; bit += 1) {
            crc =
                crc & 0x8000
                    ? ((crc << 1) ^ 0x1021) & 0xffff
                    : (crc << 1) & 0xffff;
        }
    }

    return crc;
}

function decodeStrKey(value: string, expectedVersion: number): boolean {
    if (typeof value !== 'string') return false;

    const decoded = base32Decode(value.toUpperCase());
    if (decoded === null) return false;

    // version byte + 32 byte key + 2 byte checksum
    if (decoded.length !== 35) return false;
    if (decoded[0] !== expectedVersion) return false;

    const payload = decoded.subarray(0, decoded.length - 2);
    const checksum = decoded.readUInt16LE(decoded.length - 2);

    return crc16XModem(payload) === checksum;
}

export function isStellarAccountId(value: string): boolean {
    return decodeStrKey(value, ED25519_PUBLIC_KEY_VERSION);
}

export function isStellarMuxedAddress(value: string): boolean {
    if (typeof value !== 'string' || value.length !== 69) return false;

    const decoded = base32Decode(value.toUpperCase());
    if (decoded === null || decoded.length !== 43) return false;
    if (decoded[0] !== MED25519_PUBLIC_KEY_VERSION) return false;

    const payload = decoded.subarray(0, decoded.length - 2);
    const checksum = decoded.readUInt16LE(decoded.length - 2);

    return crc16XModem(payload) === checksum;
}

export function isStellarContractId(value: string): boolean {
    return decodeStrKey(value, CONTRACT_VERSION);
}

/** `G...`, `M...` or `C...`. */
export function isStellarAddress(value: string): boolean {
    return (
        isStellarAccountId(value) ||
        isStellarMuxedAddress(value) ||
        isStellarContractId(value)
    );
}
export function isStellarTransactionHash(value: string): boolean {
    return typeof value === 'string' && TX_HASH_REGEX.test(value);
}

/**
 * Zod validators built on the StrKey checks above. They are the API's shared
 * schema fragments for Stellar identifiers.
 */
export const stellarAccountId = z
    .string()
    .refine(isStellarAccountId, { message: 'Invalid Stellar account ID (G...)' });

export const stellarContractId = z
    .string()
    .refine(isStellarContractId, { message: 'Invalid Stellar contract ID (C...)' });

export const stellarMuxedAddress = z
    .string()
    .refine(isStellarMuxedAddress, { message: 'Invalid Stellar muxed address (M...)' });

export const stellarAddress = z
    .string()
    .refine(isStellarAddress, {
        message: 'Invalid Stellar address (G..., C..., or M...)',
    });

export const stellarTxHash = z
    .string()
    .refine(isStellarTransactionHash, {
        message:
            'Invalid Stellar transaction hash (expected 64 hex characters without 0x prefix)',
    });

/** Backwards-compatible names used by existing validation modules. */
export {
    isStellarAddress as isValidStellarAddress,
    isStellarContractId as isValidStellarContractId,
    isStellarTransactionHash as isValidStellarTxHash,
};
