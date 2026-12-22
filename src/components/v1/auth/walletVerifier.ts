import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { RpcProvider, type TypedData } from 'starknet';

import {
    isValidStarknetAddress,
    isValidStellarAddress,
} from '../wallet/wallet.validations';

export type WalletSignature = string | string[];

export type WalletSignatureVerifier = (args: {
    address: string;
    message: string;
    nonce: string;
    expiresAt: Date;
    signature: WalletSignature;
}) => Promise<boolean>;

export class VerifierUnavailableError extends Error {
    public readonly code = 'VERIFIER_UNAVAILABLE';
    constructor(message: string) {
        super(message);
        this.name = 'VerifierUnavailableError';
    }
}

/**
 * Typed-data payload a StarkNet wallet signs for the login challenge. The
 * verifier rebuilds exactly the same structure from the stored challenge.
 */
export const buildStarknetTypedData = (args: {
    nonce: string;
    expiresAt: Date;
}): TypedData => ({
    types: {
        StarkNetDomain: [
            { name: 'name', type: 'shortstring' },
            { name: 'version', type: 'shortstring' },
            { name: 'chainId', type: 'shortstring' },
        ],
        Challenge: [
            { name: 'nonce', type: 'felt' },
            { name: 'expires_at', type: 'felt' },
        ],
    },
    primaryType: 'Challenge',
    domain: { name: 'Fundable', version: '1', chainId: 'SN_MAIN' },
    message: {
        nonce: `0x${args.nonce}`,
        expires_at: Math.floor(args.expiresAt.getTime() / 1000),
    },
});

const decodeStellarSignature = (signature: string): Buffer | null => {
    const trimmed = signature.trim();
    const hex = trimmed.replace(/^0x/, '');
    if (/^[0-9a-fA-F]{128}$/.test(hex)) return Buffer.from(hex, 'hex');
    if (/^[A-Za-z0-9+/]{86}==$/.test(trimmed)) {
        return Buffer.from(trimmed, 'base64');
    }
    return null;
};

/**
 * Verifies an ed25519 signature over the challenge. Accepts both a raw
 * signature of the message and the SEP-53 form (sha256 of the prefixed
 * message) produced by wallets such as Freighter.
 */
export const verifyStellarSignature: WalletSignatureVerifier = async ({
    address,
    message,
    signature,
}) => {
    if (Array.isArray(signature) || !isValidStellarAddress(address)) {
        return false;
    }
    const sig = decodeStellarSignature(signature);
    if (!sig) return false;

    try {
        const keypair = Keypair.fromPublicKey(address);
        const raw = Buffer.from(message, 'utf8');
        const sep53 = createHash('sha256')
            .update(Buffer.concat([Buffer.from('Stellar Signed Message:\n'), raw]))
            .digest();
        return keypair.verify(raw, sig) || keypair.verify(sep53, sig);
    } catch {
        return false;
    }
};

export const createStarknetSignatureVerifier = (
    getProvider: () => Pick<RpcProvider, 'verifyMessageInStarknet'> | null
): WalletSignatureVerifier => {
    return async ({ address, nonce, expiresAt, signature }) => {
        if (!isValidStarknetAddress(address)) return false;

        const provider = getProvider();
        if (!provider) {
            throw new VerifierUnavailableError(
                'StarkNet signature verification is not configured'
            );
        }

        const parts = Array.isArray(signature) ? signature : [signature];
        try {
            return await provider.verifyMessageInStarknet(
                buildStarknetTypedData({ nonce, expiresAt }),
                parts,
                address
            );
        } catch {
            return false;
        }
    };
};

const defaultStarknetVerifier = createStarknetSignatureVerifier(() => {
    const nodeUrl = process.env.CAIRO_RPC_URL;
    return nodeUrl ? new RpcProvider({ nodeUrl }) : null;
});

export const defaultWalletSignatureVerifier: WalletSignatureVerifier = (
    args
) =>
    isValidStellarAddress(args.address)
        ? verifyStellarSignature(args)
        : defaultStarknetVerifier(args);
