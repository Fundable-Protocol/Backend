import { MuxedAccount, StrKey } from '@stellar/stellar-sdk';

export interface NormalizedStellarAddress {
    accountId: string;
    muxedId?: string;
}

/** Normalize classic and muxed Stellar StrKeys to a base account and optional ID. */
export function normalizeStellarAddress(address: string): NormalizedStellarAddress {
    if (typeof address !== 'string' || !address.trim()) throw new Error('A Stellar address is required');
    const value = address.trim();
    if (StrKey.isValidEd25519PublicKey(value)) return { accountId: value };
    try {
        const muxed = MuxedAccount.fromAddress(value, '0');
        return { accountId: muxed.baseAccount().accountId(), muxedId: muxed.id() };
    } catch {
        throw new Error('Invalid Stellar account or muxed account address');
    }
}
import { StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

const STELLAR_TX_HASH_REGEX = /^[0-9a-fA-F]{64}$/;

export const stellarAccountId = z
    .string()
    .refine((value) => StrKey.isValidEd25519PublicKey(value), {
        message: 'Invalid Stellar account ID (G...)',
    });

export const stellarContractId = z
    .string()
    .refine((value) => StrKey.isValidContract(value), {
        message: 'Invalid Stellar contract ID (C...)',
    });

export const stellarMuxedAddress = z
    .string()
    .refine((value) => StrKey.isValidMed25519PublicKey(value), {
        message: 'Invalid Stellar muxed address (M...)',
    });

export const stellarAddress = z
    .string()
    .refine(
        (value) =>
            StrKey.isValidEd25519PublicKey(value) ||
            StrKey.isValidContract(value) ||
            StrKey.isValidMed25519PublicKey(value),
        {
            message: 'Invalid Stellar address (G..., C..., or M...)',
        }
    );

export const stellarTxHash = z
    .string()
    .refine((value) => STELLAR_TX_HASH_REGEX.test(value), {
        message:
            'Invalid Stellar transaction hash (expected 64 hex characters without 0x prefix)',
    });
