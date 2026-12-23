import { z } from 'zod';
import { Network } from '../../../types/enums';

const STARKNET_ADDRESS_REGEX = /^0x[0-9a-fA-F]{1,64}$/;
const STELLAR_ADDRESS_REGEX = /^G[A-Z2-7]{55}$/;
const STARKNET_HEX_SIG_REGEX = /^0x[0-9a-fA-F]{64,}$/;
const STARKNET_FELT_REGEX = /^(0x[0-9a-fA-F]{1,64}|\d+)$/;
const STELLAR_BASE64_SIG_REGEX = /^[A-Za-z0-9+/]{86}==$/;
const STELLAR_HEX_SIG_REGEX = /^(0x)?[0-9a-fA-F]{128}$/;

export const isValidStarknetAddress = (value: string): boolean => {
    if (!STARKNET_ADDRESS_REGEX.test(value)) return false;
    try {
        const n = BigInt(value);
        return n >= 0n && n < 1n << 251n;
    } catch {
        return false;
    }
};

export const isValidStellarAddress = (value: string): boolean => {
    return STELLAR_ADDRESS_REGEX.test(value);
};

export const isValidWalletAddress = (value: string): boolean => {
    return isValidStarknetAddress(value) || isValidStellarAddress(value);
};

export const normalizeWalletAddress = (value: string): string => {
    const trimmed = value.trim();
    if (isValidStarknetAddress(trimmed)) {
        return trimmed.toLowerCase();
    }
    return trimmed;
};

export const verifyOwnershipSignature = (params: {
    address: string;
    message: string;
    signature: string | string[];
}): boolean => {
    const { address, message, signature } = params;
    if (!message || message.trim().length === 0) {
        return false;
    }

    if (isValidStarknetAddress(address)) {
        if (Array.isArray(signature)) {
            return (
                signature.length >= 2 &&
                signature.every((part) => STARKNET_FELT_REGEX.test(part.trim()))
            );
        }
        return STARKNET_HEX_SIG_REGEX.test(signature.trim());
    }

    if (isValidStellarAddress(address)) {
        if (Array.isArray(signature)) {
            return false;
        }
        const trimmed = signature.trim();
        return (
            STELLAR_BASE64_SIG_REGEX.test(trimmed) ||
            STELLAR_HEX_SIG_REGEX.test(trimmed)
        );
    }

    return false;
};

export const linkWalletSchema = z
    .object({
        address: z
            .string()
            .trim()
            .refine(
                (val) => isValidWalletAddress(val),
                'address must be a valid StarkNet or Stellar wallet address'
            ),
        network: z.nativeEnum(Network, {
            errorMap: () => ({
                message: `network must be one of: ${Object.values(Network).join(', ')}`,
            }),
        }),
        chainId: z.string().trim().min(1).optional(),
        chainName: z.string().trim().min(1).optional(),
        message: z.string().trim().min(1, 'message is required'),
        signature: z.union([
            z.string().trim().min(1, 'signature is required'),
            z
                .array(z.string().trim().min(1))
                .min(2, 'signature array must contain at least 2 elements'),
        ]),
    })
    .superRefine((data, ctx) => {
        if (
            !verifyOwnershipSignature({
                address: data.address,
                message: data.message,
                signature: data.signature,
            })
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['signature'],
                message: 'Invalid ownership signature for wallet address',
            });
        }
    });

export const unlinkWalletParamsSchema = z.object({
    id: z.string().trim().min(1, 'wallet id is required'),
});

export type LinkWalletInput = z.infer<typeof linkWalletSchema>;
export type UnlinkWalletParams = z.infer<typeof unlinkWalletParamsSchema>;
