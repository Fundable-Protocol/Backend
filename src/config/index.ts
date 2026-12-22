import { env } from 'process';
import { z } from 'zod';

export const configSchema = z.object({
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z
        .string()
        .url()
        .default('postgres://user:password@localhost:5432/db'),
    DATABASE_PORT: z.coerce.number().default(5432),
    JWT_SECRET: z
        .string()
        .min(32, 'JWT_SECRET must be at least 32 chars')
        .default('super_secret_long_string_at_least_32_chars'),
    HASH_PEPPER: z
        .string()
        .min(16, 'HASH_PEPPER must be at least 16 chars')
        .default('secure_random_pepper_at_least_16_chars'),
    NODE_ENV: z
        .enum([
            'development',
            'staging',
            'production',
            'test',
            'testing',
            'local_dev',
            'dev',
        ])
        .default('development'),
const configSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  DATABASE_PORT: z.coerce.number(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 chars"),
  HASH_PEPPER: z.string().min(16, "HASH_PEPPER must be at least 16 chars"),
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  STELLAR_RPC_URL: z.string().url().default('https://soroban-testnet.stellar.org'),
  STELLAR_TX_RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  STELLAR_TX_RECONCILE_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  STELLAR_TX_RECONCILE_BATCH_SIZE: z.coerce.number().int().positive().default(50),
});

const parsedConfig = configSchema.safeParse(env);

export const config = parsedConfig.success
    ? parsedConfig.data
    : configSchema.parse({});

const appConfigs = {
    isProd: ['prod', 'production'].includes(env.NODE_ENV!),
    isDev: ['dev', 'development'].includes(env.NODE_ENV!),
    isLocalDev: 'local_dev' === env.NODE_ENV!,
    isStaging: env.NODE_ENV === 'staging',
    isTestMode: ['test', 'testing'].includes(env.NODE_ENV!),
    port: env.PORT || 8002,
    dbUrl: ['test', 'testing'].includes(env.NODE_ENV!)
        ? env.TEST_DATABASE_URL
        : env.DATABASE_URL,
    dbName: env.DATABASE_NAME,
    dbConfigs: {
        DATABASE_URL: env.DATABASE_URL,
        DATABASE_NAME: env.DATABASE_NAME,
        DATABASE_HOST: env.DATABASE_HOST,
        DATABASE_PORT: env.DATABASE_PORT,
        DATABASE_USERNAME: env.DATABASE_USERNAME,
        DATABASE_PASSWORD: env.DATABASE_PASSWORD,
    },
    environment: env.NODE_ENV || 'dev',
    authConfig: {
        saltRound: 10,
        jwtSecret: env.JWT_SECRET || 'secret',
        hashPepper: env.HASH_PEPPER || '',
        sessionLifeSpan: '2 days',
        maxInactivity: '4 hours',
    },
    seedData: {
        firstName: env.SEED_FIRST_NAME!,
        lastName: env.SEED_LAST_NAME!,
        email: env.SEED_EMAIL!,
        password: env.SEED_PASSWORD!,
        phonePrefix: env.SEED_PHONE_PREFIX!,
        phone: env.SEED_PHONE!,
    },
    platformConfig: {
        name: 'fundable-server',
        description: env.PLATFORM_DESCRIPTION ?? '',
    },
};

export default appConfigs;
