import { z } from 'zod';

const usernameSchema = z
    .string()
    .trim()
    .min(3, 'username must be at least 3 characters')
    .max(50, 'username must be at most 50 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'username may only contain letters, numbers, and underscores');

export const updateUserSchema = z
    .object({
        username: usernameSchema,
    })
    .strict();

export const listUsersQuerySchema = z.object({
    page: z
        .string()
        .optional()
        .default('1')
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1)),
    limit: z
        .string()
        .optional()
        .default('20')
        .transform((value) => Number(value))
        .pipe(z.number().int().min(1).max(100)),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
