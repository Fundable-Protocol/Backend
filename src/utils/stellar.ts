import { MuxedAccount } from '@stellar/stellar-sdk';

export interface NormalizedStellarAddress {
    accountId: string;
    muxedId?: string;
}

/**
 * Resolve both classic Stellar account IDs (G...) and muxed account IDs (M...)
 * to a stable base account plus an optional memo-like muxed ID.
 */
export function normalizeStellarAddress(address: string): NormalizedStellarAddress {
    if (typeof address !== 'string' || !address.trim()) {
        throw new Error('A Stellar address is required');
    }

    const normalized = address.trim();
    try {
        const muxed = MuxedAccount.fromAddress(normalized);
        const accountId = muxed.baseAccount().accountId();
        const muxedId = normalized.startsWith('M') ? String(muxed.id) : undefined;
        return muxedId === undefined ? { accountId } : { accountId, muxedId };
    } catch {
        throw new Error('Invalid Stellar account or muxed account address');
    }
}
