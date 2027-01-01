import { z } from 'zod';

import {
    DistributionStatus,
    DistributionType,
    Network,
} from '../../../types/enums';
import {
    isStellarAccountId,
    isStellarContractId,
    isStellarTransactionHash,
} from '../../../utils/stellar';

export class ValidationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ValidationError';
    }
}

// Helper function to validate Ethereum addresses
const ethereumAddressRegex = /^0x[a-fA-F0-9]{40}$/;

const ethereumTransactionHashRegex = /^0x[a-fA-F0-9]{64}$/;

const decimalStringRegex = /^\d+(\.\d+)?$/;

/**
 * Networks that are served by the Stellar chain.
 *
 * `Network` does not expose Stellar-specific values yet (see the network enum
 * work tracked separately), so `mainnet`/`testnet` are the Stellar networks
 * here and `polygon`/`bsc`/`arbitrum`/`optimism` keep the EVM rules. A missing
 * network is treated like the entity default (`mainnet`).
 *
 * On a Stellar network an EVM `0x` address is still accepted so existing EVM
 * clients that do not send a `network` value keep working unchanged.
 */
const stellarNetworks: ReadonlySet<Network> = new Set([
    Network.MAINNET,
    Network.TESTNET,
]);

export const isStellarNetwork = (network?: Network | null): boolean =>
    network === undefined || network === null
        ? true
        : stellarNetworks.has(network);

type AddressField = 'userAddress' | 'tokenAddress';

const validateAddress = (
    field: AddressField,
    value: string,
    network?: Network
): string | undefined => {
    if (ethereumAddressRegex.test(value)) return undefined;

    if (!isStellarNetwork(network)) {
        return `${field} must be a valid Ethereum address (0x followed by 40 hex characters)`;
    }

    if (field === 'tokenAddress') {
        if (isStellarContractId(value)) return undefined;
        if (isStellarAccountId(value)) {
            return `${field} on Stellar must be a contract ID (C...), not an account address (G...)`;
        }

        return `${field} on Stellar must be a valid contract ID (C... followed by 55 base32 characters)`;
    }

    if (isStellarAccountId(value) || isStellarContractId(value)) {
        return undefined;
    }

    return `${field} must be a valid Stellar account (G...), Stellar contract (C...) or Ethereum (0x...) address`;
};

const validateTransactionHash = (
    value: string,
    network?: Network
): string | undefined => {
    if (isStellarTransactionHash(value)) {
        if (isStellarNetwork(network) || value.startsWith('0x')) return undefined;

        return 'transactionHash must be a 0x-prefixed 32-byte hash on this network';
    }

    if (ethereumTransactionHashRegex.test(value)) {
        return undefined;
    }

    return 'transactionHash must be a 32-byte transaction hash (64 hex characters)';
};

type RefinablePayload = {
    userAddress?: string;
    tokenAddress?: string;
    transactionHash?: string;
    network?: Network;
};

const refineDistributionPayload = (
    payload: RefinablePayload,
    ctx: z.RefinementCtx
): void => {
    const { network } = payload;

    if (payload.userAddress !== undefined) {
        const message = validateAddress(
            'userAddress',
            payload.userAddress,
            network
        );

        if (message) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['userAddress'],
                message,
            });
        }
    }

    if (payload.tokenAddress !== undefined) {
        const message = validateAddress(
            'tokenAddress',
            payload.tokenAddress,
            network
        );

        if (message) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['tokenAddress'],
                message,
            });
        }
    }

    if (payload.transactionHash !== undefined) {
        const message = validateTransactionHash(
            payload.transactionHash,
            network
        );

        if (message) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['transactionHash'],
                message,
            });
        }
    }
};

const distributionFields = {
    userAddress: z.string(),

    tokenAddress: z.string(),

    tokenSymbol: z
        .string()
        .min(1, 'tokenSymbol is required')
        .max(20, 'tokenSymbol must be max 20 characters'),

    tokenDecimals: z
        .number()
        .int('tokenDecimals must be an integer')
        .min(0, 'tokenDecimals must be at least 0')
        .max(30, 'tokenDecimals must be at most 30'),

    totalAmount: z
        .string()
        .regex(decimalStringRegex, 'totalAmount must be a valid decimal string'),

    feeAmount: z
        .string()
        .regex(decimalStringRegex, 'feeAmount must be a valid decimal string'),

    totalRecipients: z
        .number()
        .int('totalRecipients must be an integer')
        .min(1, 'totalRecipients must be at least 1'),

    distributionType: z.nativeEnum(DistributionType, {
        error: 'distributionType must be a valid DistributionType',
    }),

    usdRate: z
        .string()
        .regex(decimalStringRegex, 'usdRate must be a valid decimal string')
        .optional(),

    chainName: z
        .string()
        .max(50, 'chainName must be max 50 characters')
        .optional(),

    network: z
        .nativeEnum(Network, {
            error: 'network must be a valid Network',
        })
        .optional(),

    transactionHash: z.string().optional(),

    metadata: z.record(z.string(), z.any()).nullable().optional(),
};

export const createDistributionSchema = z
    .object(distributionFields)
    .superRefine(refineDistributionPayload);

export const updateDistributionSchema = z
    .object({
        ...distributionFields,
        status: z
            .nativeEnum(DistributionStatus, {
                error: 'status must be a valid DistributionStatus',
            })
            .optional(),
    })
    .partial()
    .superRefine(refineDistributionPayload);

export const updateDistributionParamsSchema = z.object({
    id: z.string().uuid('id must be a valid UUID'),
});

export type CreateDistributionInput = z.infer<typeof createDistributionSchema>;

export type CreateDistributionInput = z.infer<typeof createDistributionSchema>
export type UpdateDistributionInput = z.infer<typeof updateDistributionSchema>

const positiveInteger = z.union([z.string().regex(/^\d+$/), z.number()])
  .transform(Number)
  .refine((value) => Number.isSafeInteger(value) && value >= 1, "must be a positive safe integer")

export const listDistributionsQuerySchema = z.object({
  status: z.nativeEnum(DistributionStatus).optional(),
  network: z.nativeEnum(Network).optional(),
  distributionType: z.nativeEnum(DistributionType).optional(),
  userAddress: z.string().regex(ethereumAddressRegex, "userAddress must be a valid Ethereum address")
    .transform((value) => value.toLowerCase()).optional(),
  page: positiveInteger.refine((value) => value <= Math.floor(Number.MAX_SAFE_INTEGER / 100),
    "page is too large").default(1),
  limit: positiveInteger.transform((value) => Math.min(value, 100)).default(20),
})

export type ListDistributionsQuery = z.infer<typeof listDistributionsQuerySchema>
export type UpdateDistributionInput = z.infer<typeof updateDistributionSchema>;
