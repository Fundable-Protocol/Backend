import { z } from 'zod';

const booleanFromEnv = z.preprocess(
    (value) => {
        if (value === undefined || value === '') return false;
        if (typeof value === 'boolean') return value;
        return String(value).toLowerCase() === 'true' || value === '1';
    },
    z.boolean()
);

const baseConfigSchema = z.object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().url(),
    DATABASE_HOST: z.string().min(1),
    DATABASE_PORT: z.coerce.number().int().positive().default(5432),
    DATABASE_USERNAME: z.string().min(1),
    DATABASE_PASSWORD: z.string().min(1),
    DATABASE_NAME: z.string().min(1),
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
    HASH_PEPPER: z.string().min(16, 'HASH_PEPPER must be at least 16 chars'),
    NODE_ENV: z
        .enum(['development', 'staging', 'production', 'test'])
        .default('development'),
    ALLOWED_ORIGINS: z
        .string()
        .default('http://localhost:3000,http://localhost:3001')
        .transform((value) =>
            value
                .split(',')
                .map((origin) => origin.trim())
                .filter(Boolean)
        ),
    CAIRO_MOCK: booleanFromEnv,
    CAIRO_RPC_URL: z.string().url().optional(),
    CAIRO_ACCOUNT_ADDRESS: z.string().min(1).optional(),
    CAIRO_PRIVATE_KEY: z.string().min(1).optional(),
    CAIRO_FACTORY_CONTRACT_ADDRESS: z.string().min(1).optional(),
});

const configSchema = baseConfigSchema.superRefine((env, context) => {
    if (env.CAIRO_MOCK) return;

    for (const key of [
        'CAIRO_RPC_URL',
        'CAIRO_ACCOUNT_ADDRESS',
        'CAIRO_PRIVATE_KEY',
        'CAIRO_FACTORY_CONTRACT_ADDRESS',
    ] as const) {
        if (!env[key]) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `${key} is required when CAIRO_MOCK is false`,
            });
        }
    }
});

export type AppConfig = {
    port: number;
    environment: 'development' | 'staging' | 'production' | 'test';
    isDev: boolean;
    isLocalDev: boolean;
    isProd: boolean;
    isStaging: boolean;
    isTestMode: boolean;
    dbConfigs: {
        DATABASE_URL: string;
        DATABASE_HOST: string;
        DATABASE_PORT: number;
        DATABASE_USERNAME: string;
        DATABASE_PASSWORD: string;
        DATABASE_NAME: string;
    };
    authConfig: {
        jwtSecret: string;
        hashPepper: string;
    };
    allowedOrigins: string[];
    cairoConfig: {
        mock: boolean;
        rpcUrl?: string;
        accountAddress?: string;
        privateKey?: string;
        factoryContractAddress?: string;
    };
    platformConfig: {
        name: string;
    };
};

const formatConfigError = (error: z.ZodError) =>
    error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);

export const createAppConfigs = (
    environment: NodeJS.ProcessEnv = process.env
): AppConfig => {
    const parsed = configSchema.safeParse(environment);

    if (!parsed.success) {
        process.stderr.write(
            `${JSON.stringify({
                event: 'invalid_environment_configuration',
                errors: formatConfigError(parsed.error),
            })}\n`
        );
        throw new Error('Invalid environment configuration');
    }

    const env = parsed.data;
    const isDev = env.NODE_ENV === 'development';
    const isTestMode = env.NODE_ENV === 'test';

    return {
        port: env.PORT,
        environment: env.NODE_ENV,
        isDev,
        isLocalDev: isDev && ['localhost', '127.0.0.1'].includes(env.DATABASE_HOST),
        isProd: env.NODE_ENV === 'production',
        isStaging: env.NODE_ENV === 'staging',
        isTestMode,
        dbConfigs: {
            DATABASE_URL: env.DATABASE_URL,
            DATABASE_HOST: env.DATABASE_HOST,
            DATABASE_PORT: env.DATABASE_PORT,
            DATABASE_USERNAME: env.DATABASE_USERNAME,
            DATABASE_PASSWORD: env.DATABASE_PASSWORD,
            DATABASE_NAME: env.DATABASE_NAME,
        },
        authConfig: {
            jwtSecret: env.JWT_SECRET,
            hashPepper: env.HASH_PEPPER,
        },
        allowedOrigins: env.ALLOWED_ORIGINS,
        cairoConfig: {
            mock: env.CAIRO_MOCK,
            rpcUrl: env.CAIRO_RPC_URL,
            accountAddress: env.CAIRO_ACCOUNT_ADDRESS,
            privateKey: env.CAIRO_PRIVATE_KEY,
            factoryContractAddress: env.CAIRO_FACTORY_CONTRACT_ADDRESS,
        },
        platformConfig: { name: 'Fundable' },
    };
};

const appConfigs = createAppConfigs();

export const config = appConfigs;
export default appConfigs;
