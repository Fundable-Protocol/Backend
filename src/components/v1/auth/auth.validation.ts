import { z } from 'zod';

const emailSchema = z
    .string()
    .trim()
    .email()
    .transform((email) => email.toLowerCase());

const rawTokenSchema = z.string().min(1).max(256);

export const requestAuthEmailSchema = z.object({
    email: emailSchema,
});

export const resetPasswordSchema = z.object({
    token: rawTokenSchema,
    password: z
        .string()
        .min(12)
        .refine(
            (password) => Buffer.byteLength(password, 'utf8') <= 72,
            'password must be at most 72 bytes'
        ),
});

export const verifyEmailSchema = z.object({
    token: rawTokenSchema,
});

export type RequestAuthEmailInput = z.infer<typeof requestAuthEmailSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
