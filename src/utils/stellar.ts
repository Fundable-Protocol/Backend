import { z } from 'zod';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const BASE32_LOOKUP = new Map<string, number>(
    Array.from(BASE32_ALPHABET, (char, index) => [char, index])
);

const VERSION_BYTE_ED25519_PUBLIC_KEY = 6 << 3; // 'G' (48)
const VERSION_BYTE_CONTRACT = 2 << 3; // 'C' (16)
const VERSION_BYTE_MUXED_ACCOUNT = 12 << 3; // 'M' (96)

const STELLAR_TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;

const crc16Xmodem = (bytes: Uint8Array): number => {
    let crc = 0x0000;
    for (let i = 0; i < bytes.length; i++) {
        crc ^= bytes[i]! << 8;
        for (let bit = 0; bit < 8; bit++) {
            if ((crc & 0x8000) !== 0) {
                crc = ((crc << 1) ^ 0x1021) & 0xffff;
            } else {
                crc = (crc << 1) & 0xffff;
            }
        }
    }
    return crc;
};

const decodeBase32NoPad = (input: string): Uint8Array | null => {
    let bits = 0;
    let value = 0;
    const output: number[] = [];

    for (let i = 0; i < input.length; i++) {
        const idx = BASE32_LOOKUP.get(input[i]!);
        if (idx === undefined) {
            return null;
        }
        value = (value << 5) | idx;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            output.push((value >>> bits) & 0xff);
        }
    }

    if (bits > 0 && (value & ((1 << bits) - 1)) !== 0) {
        return null;
    }

    return new Uint8Array(output);
};

const isValidStrKey = (
    value: string,
    expectedVersionByte: number,
    expectedEncodedLength: number,
    expectedDecodedLength: number
): boolean => {
    if (value.length !== expectedEncodedLength) {
        return false;
    }

    const decoded = decodeBase32NoPad(value);
    if (!decoded || decoded.length !== expectedDecodedLength) {
        return false;
    }

    if (decoded[0] !== expectedVersionByte) {
        return false;
    }

    const payloadWithVersion = decoded.subarray(0, decoded.length - 2);
    const expectedCrc =
        decoded[decoded.length - 2]! | (decoded[decoded.length - 1]! << 8);
    const actualCrc = crc16Xmodem(payloadWithVersion);

    return expectedCrc === actualCrc;
};

export const isValidStellarAccountId = (value: string): boolean =>
    isValidStrKey(value, VERSION_BYTE_ED25519_PUBLIC_KEY, 56, 35);

export const isValidStellarContractId = (value: string): boolean =>
    isValidStrKey(value, VERSION_BYTE_CONTRACT, 56, 35);

export const isValidStellarMuxedAddress = (value: string): boolean =>
    isValidStrKey(value, VERSION_BYTE_MUXED_ACCOUNT, 69, 43);

export const isValidStellarAddress = (value: string): boolean =>
    isValidStellarAccountId(value) ||
    isValidStellarContractId(value) ||
    isValidStellarMuxedAddress(value);

export const isValidStellarTxHash = (value: string): boolean =>
    STELLAR_TX_HASH_REGEX.test(value);

export const stellarAccountId = z.string().refine(isValidStellarAccountId, {
    message: 'Invalid Stellar account ID (G...)',
});

export const stellarContractId = z.string().refine(isValidStellarContractId, {
    message: 'Invalid Stellar contract ID (C...)',
});

export const stellarMuxedAddress = z
    .string()
    .refine(isValidStellarMuxedAddress, {
        message: 'Invalid Stellar muxed address (M...)',
    });

export const stellarAddress = z.string().refine(isValidStellarAddress, {
    message: 'Invalid Stellar address (G..., C..., or M...)',
});

export const stellarTxHash = z.string().refine(isValidStellarTxHash, {
    message:
        'Invalid Stellar transaction hash (expected 64 hex characters without 0x prefix)',
});
