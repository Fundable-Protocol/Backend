import { z } from 'zod';
import { DonationStatus, Network } from '../../../types/enums';
import {
    isValidStellarAddress,
    isValidStellarContractId,
    isValidStellarTxHash,
} from '../../../utils/stellar';

const ethereumAddressRegex = /^0x[a-fA-F0-9]{40}$/;
const decimalStringRegex = /^\d+(\.\d+)?$/;
const starknetTransactionHashRegex = /^0x([A-Fa-f0-9]{1,64})$/;
const MAX_DECIMAL_PRECISION = 65;
const MAX_DECIMAL_SCALE = 30;

const STELLAR_NETWORKS = new Set<Network>([
    Network.STELLAR,
    Network.STELLAR_MAINNET,
    Network.STELLAR_TESTNET,
]);

const isStellarNetwork = (network?: Network): boolean =>
    network !== undefined && STELLAR_NETWORKS.has(network);

const decimal65x30 = (fieldName: string) =>
    z
        .string({ error: 'Required' })
        .regex(
            decimalStringRegex,
            `${fieldName} must be a valid decimal string`
        )
        .refine(
            (val) => {
                const parts = val.split('.');
                const intDigits = (parts[0] ?? '').replace(/^0+/, '') || '0';
                const fracDigits = parts[1] ?? '';
                return (
                    intDigits.length + fracDigits.length <=
                        MAX_DECIMAL_PRECISION &&
                    fracDigits.length <= MAX_DECIMAL_SCALE
                );
            },
            {
                message: `${fieldName} exceeds decimal(${MAX_DECIMAL_PRECISION},${MAX_DECIMAL_SCALE}) limits`,
            }
        );

export const createDonationSchema = z.object({
    campaignId: z.string({ error: 'Required' }).min(1, 'campaignId is required'),

    campaignRef: z.string().nullable().optional(),
    campaignTitle: z
        .string()
        .max(255, 'campaignTitle must be at most 255 characters')
        .nullable()
        .optional(),

    donorId: z.string().nullable().optional(),

    donorAddress: z.string({ error: 'Required' }).min(1, 'donorAddress is required'),

    donorName: z
        .string()
        .max(255, 'donorName must be at most 255 characters')
        .nullable()
        .optional(),

    tokenAddress: z.string({ error: 'Required' }).min(1, 'tokenAddress is required'),

    tokenSymbol: z
        .string({ error: 'Required' })
        .min(1, 'tokenSymbol is required')
        .max(20, 'tokenSymbol must be at most 20 characters'),

    tokenDecimals: z
        .number({ error: 'Required' })
        .int('tokenDecimals must be an integer')
        .min(0, 'tokenDecimals must be at least 0')
        .max(30, 'tokenDecimals must be at most 30'),

    amount: decimal65x30('amount'),

    usdAmount: decimal65x30('usdAmount').optional(),

    gasFee: decimal65x30('gasFee').optional(),

    transactionHash: z.string().nullable().optional(),

    blockNumber: z
        .string()
        .regex(/^\d+$/, 'blockNumber must be a non-negative integer string')
        .nullable()
        .optional(),

    blockTimestamp: z.string().datetime().nullable().optional(),

    network: z
        .nativeEnum(Network, {
            error: 'network must be a valid Network',
        })
        .optional(),

    isAnonymous: z.boolean().optional(),

    message: z
        .string()
        .max(1000, 'message must be at most 1000 characters')
        .nullable()
        .optional(),
}).superRefine((data, ctx) => {
    if (isStellarNetwork(data.network)) {
        if (!isValidStellarAddress(data.donorAddress)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['donorAddress'],
                message:
                    'donorAddress must be a valid Stellar address (G..., C..., or M...)',
            });
        }

        if (!isValidStellarContractId(data.tokenAddress)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['tokenAddress'],
                message:
                    'tokenAddress must be a valid Stellar contract ID (C...)',
            });
        }

        if (
            data.transactionHash !== undefined &&
            data.transactionHash !== null &&
            !isValidStellarTxHash(data.transactionHash)
        ) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['transactionHash'],
                message:
                    'transactionHash must be a valid Stellar transaction hash (64 hex characters without 0x prefix)',
            });
        }

        return;
    }

    if (!ethereumAddressRegex.test(data.donorAddress)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['donorAddress'],
            message: 'donorAddress must be a valid Ethereum address',
        });
    }

    if (!ethereumAddressRegex.test(data.tokenAddress)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['tokenAddress'],
            message: 'tokenAddress must be a valid Ethereum address',
        });
    }

    if (
        data.transactionHash !== undefined &&
        data.transactionHash !== null &&
        !starknetTransactionHashRegex.test(data.transactionHash)
    ) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['transactionHash'],
            message: 'transactionHash must be a valid transaction hash',
        });
    }
});

export const verifyDonationSchema = z
    .object({
        transactionHash: z
            .string()
            .regex(
                starknetTransactionHashRegex,
                'transactionHash must be a valid transaction hash'
            )
            .optional(),
    })
    .strict();

const listDonationsQueryBaseSchema = z.object({
    page: z
        .string()
        .optional()
        .transform((val) => {
            const n = val ? Number(val) : 1;
            return Number.isNaN(n) || n < 1 ? 1 : Math.floor(n);
        }),
    limit: z
        .string()
        .optional()
        .transform((val) => {
            const n = val ? Number(val) : 20;
            if (Number.isNaN(n) || n < 1) return 20;
            return Math.min(Math.floor(n), 100);
        }),
    confirmed: z
        .enum(['true', 'false'])
        .optional()
        .transform((val) => {
            if (val === 'true') return true;
            if (val === 'false') return false;
            return undefined;
        }),
    sort_by: z
        .enum([
            'created_at',
            'amount',
            'status',
            'confirmed_at',
            'campaign_ref',
            'campaign_title',
            'donor_address',
        ])
        .optional()
        .default('created_at'),
    sort_order: z.enum(['asc', 'desc']).optional().default('desc'),
    from_date: z.string().datetime().optional(),
    to_date: z.string().datetime().optional(),
    min_amount: z
        .string()
        .regex(decimalStringRegex, 'min_amount must be a valid decimal string')
        .optional(),
    max_amount: z
        .string()
        .regex(decimalStringRegex, 'max_amount must be a valid decimal string')
        .optional(),
    campaign_id: z.string().optional(),
    donor_id: z.string().optional(),
    donor_address: z.string().optional(),
    network: z
        .nativeEnum(Network, {
            error: 'network must be a valid Network',
        })
        .optional(),
    donation_token: z.string().optional(),
    status: z
        .nativeEnum(DonationStatus, {
            error: 'status must be a valid DonationStatus',
        })
        .optional(),
    search: z
        .string()
        .max(255, 'search must be at most 255 characters')
        .optional(),
});

const validateDonorAddressFilter = (
    data: { donor_address?: string; network?: Network },
    ctx: z.RefinementCtx
) => {
    if (data.donor_address === undefined) {
        return;
    }

    if (isStellarNetwork(data.network)) {
        if (!isValidStellarAddress(data.donor_address)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['donor_address'],
                message:
                    'donor_address must be a valid Stellar address (G..., C..., or M...)',
            });
        }
        return;
    }

    if (data.network !== undefined) {
        if (!ethereumAddressRegex.test(data.donor_address)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['donor_address'],
                message: 'donor_address must be a valid Ethereum address',
            });
        }
        return;
    }

    if (
        !ethereumAddressRegex.test(data.donor_address) &&
        !isValidStellarAddress(data.donor_address)
    ) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['donor_address'],
            message:
                'donor_address must be a valid Ethereum or Stellar address',
        });
    }
};

export const listDonationsQuerySchema = listDonationsQueryBaseSchema.superRefine(
    validateDonorAddressFilter
);

export const listCampaignDonationsQuerySchema = listDonationsQueryBaseSchema
    .omit({
        campaign_id: true,
    })
    .superRefine(validateDonorAddressFilter);
export const listUserDonationsQuerySchema = listDonationsQueryBaseSchema
    .omit({
        donor_id: true,
    })
    .superRefine(validateDonorAddressFilter);
export const donationParamsSchema = z.object({
    id: z.string().uuid('id must be a valid UUID'),
});

export type CreateDonationInput = z.infer<typeof createDonationSchema>;
export type VerifyDonationInput = z.infer<typeof verifyDonationSchema>;
export type ListDonationsQuery = z.infer<typeof listDonationsQuerySchema>;
