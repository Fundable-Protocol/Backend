import { z } from "zod"
import { Network } from "../../../types/enums"

// Helper function to validate decimal strings using decimal.js precision
const decimalStringRegex = /^-?\d+(\.\d+)?$/

export const feeConfigSchema = z.object({
  chainName: z
    .string()
    .max(100, "chainName must be at most 100 characters"),
  network: z
    .nativeEnum(Network, {
      errorMap: () => ({ message: "network must be a valid Network" }),
    }),
  chainId: z
    .string()
    .trim()
    .refine((s) => /^\d+$/.test(s), "chainId must be a positive integer string"),
  amount: z
    .string()
    .regex(decimalStringRegex, "amount must be a valid decimal string"),
})

export type FeeConfigInput = z.infer<typeof feeConfigSchema>

export const feeConfigUpdateSchema = feeConfigSchema.partial()

export type FeeConfigUpdateInput = z.infer<typeof feeConfigUpdateSchema>

export const feeConfigQuerySchema = z.object({
  network: z.nativeEnum(Network).optional(),
  chainId: z.string().trim().optional(),
  chainName: z.string().optional(),
})

export type FeeConfigQueryInput = z.infer<typeof feeConfigQuerySchema>