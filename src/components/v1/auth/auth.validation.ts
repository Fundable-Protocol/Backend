import { z } from 'zod';

import { Network } from '../../../types/enums';
import { isValidWalletAddress } from '../wallet/wallet.validations';

const emailSchema = z
    .string()
    .trim()
    .toLowerCase()
    .email('must be a valid email address')
    .max(254, 'must be at most 254 characters');

const walletAddressSchema = z
    .string()
    .trim()
    .refine(
        (val) => isValidWalletAddress(val),
        'must be a valid StarkNet or Stellar wallet address'
    );

export const registerSchema = z.object({
    email: emailSchema,
    password: z
        .string()
        .min(8, 'must be at least 8 characters')
        .max(128, 'must be at most 128 characters'),
    username: z
        .string()
        .trim()
        .min(1, 'cannot be empty')
        .max(64, 'must be at most 64 characters')
        .optional(),
});

export const loginSchema = z.object({
    email: emailSchema,
    password: z.string().min(1, 'is required').max(128),
});

export const walletNonceSchema = z.object({
    address: walletAddressSchema,
});

export const walletVerifySchema = z.object({
    address: walletAddressSchema,
    nonce: z
        .string()
        .trim()
        .regex(/^[0-9a-f]{32}$/, 'must be a valid nonce'),
    signature: z.union([
        z.string().trim().min(1, 'is required'),
        z.array(z.string().trim().min(1)).min(2),
    ]),
    network: z.nativeEnum(Network).optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type WalletNonceInput = z.infer<typeof walletNonceSchema>;
export type WalletVerifyInput = z.infer<typeof walletVerifySchema>;
