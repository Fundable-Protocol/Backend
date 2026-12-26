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

export const isValidStellarAddress = (value: string): boolean =>
    stellarAddress.safeParse(value).success;

export const isValidStellarContractId = (value: string): boolean =>
    stellarContractId.safeParse(value).success;

export const isValidStellarTxHash = (value: string): boolean =>
    stellarTxHash.safeParse(value).success;
