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
