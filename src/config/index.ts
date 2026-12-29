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
const configSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url().default('postgres://user:password@localhost:5432/db'),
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
    .enum(['development', 'staging', 'production', 'test', 'testing', 'local_dev', 'dev'])
    .default('development'),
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
export const config = parsedConfig.success ? parsedConfig.data : configSchema.parse({});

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

const DEFAULT_DEV_ALLOWED_ORIGINS = [
    'http://localhost:3000',
    'http://localhost:3001',
];

const TRUST_PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);
const IPV4_OR_CIDR_REGEX =
    /^(?:\d{1,3}\.){3}\d{1,3}(?:\/(?:[0-9]|[1-2][0-9]|3[0-2]))?$/;
const IPV6_OR_CIDR_REGEX =
    /^[0-9a-fA-F:]+(?:\/(?:[0-9]|[1-9][0-9]|1[01][0-9]|12[0-8]))?$/;

export type TrustProxySetting = boolean | number | string;

export function parseAllowedOrigins(
    raw: string | undefined,
    isProduction: boolean
): string[] {
    if (!raw || raw.trim() === '') {
        return isProduction ? [] : [...DEFAULT_DEV_ALLOWED_ORIGINS];
    }

    const origins = raw
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);

    for (const origin of origins) {
        let parsed: URL;
        try {
            parsed = new URL(origin);
        } catch {
            throw new Error(`Invalid origin in ALLOWED_ORIGINS: "${origin}"`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error(
                `ALLOWED_ORIGINS entries must use http or https: "${origin}"`
            );
        }
    }

    return origins.map((origin) => origin.replace(/\/+$/, ''));
}

export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
    if (!raw || raw.trim() === '') {
        return false;
    }

    const trimmed = raw.trim();
    const lowered = trimmed.toLowerCase();

    if (lowered === 'false' || lowered === '0') {
        return false;
    }
    if (lowered === 'true') {
        return true;
    }
    if (/^\d+$/.test(trimmed)) {
        const hops = Number(trimmed);
        if (!Number.isSafeInteger(hops) || hops < 0) {
            throw new Error(`Invalid TRUST_PROXY hop count: "${raw}"`);
        }
        return hops;
    }

    const tokens = trimmed
        .split(',')
        .map((token) => token.trim())
        .filter((token) => token.length > 0);

    if (tokens.length === 0) {
        return false;
    }

    for (const token of tokens) {
        const normalized = token.toLowerCase();
        const isValid =
            TRUST_PROXY_KEYWORDS.has(normalized) ||
            IPV4_OR_CIDR_REGEX.test(token) ||
            (token.includes(':') && IPV6_OR_CIDR_REGEX.test(token));
        if (!isValid) {
            throw new Error(`Invalid TRUST_PROXY value: "${raw}"`);
        }
    }

    return tokens.join(', ');
}

const nodeEnvSchema = z
    .enum([
        'development',
        'dev',
        'local_dev',
        'staging',
        'production',
        'prod',
        'test',
        'testing',
    ])
    .default('development');

const baseConfigSchema = z.object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().optional(),
    DATABASE_PORT: z.coerce.number().int().positive().default(5432),
    // Optional PostgreSQL SSL settings; parsed/validated in
    // src/config/persistence/database-ssl.ts.
    DATABASE_SSL: z.string().optional(),
    DATABASE_SSL_CA: z.string().optional(),
    DATABASE_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
    JWT_SECRET: z.string().optional(),
    HASH_PEPPER: z.string().optional(),
    NODE_ENV: nodeEnvSchema,
    ALLOWED_ORIGINS: z.string().optional(),
    TRUST_PROXY: z.string().optional(),
    STELLAR_RPC_URL: z
        .string()
        .url()
        .default('https://soroban-testnet.stellar.org'),
    STELLAR_TX_RECONCILE_INTERVAL_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(30_000),
    STELLAR_TX_RECONCILE_TIMEOUT_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(600_000),
    STELLAR_TX_RECONCILE_BATCH_SIZE: z.coerce
        .number()
        .int()
        .positive()
        .default(50),
});

export interface RuntimeConfig {
    PORT: number;
    DATABASE_URL?: string;
    DATABASE_PORT: number;
    DATABASE_SSL?: string;
    DATABASE_SSL_CA?: string;
    DATABASE_SSL_REJECT_UNAUTHORIZED?: string;
    JWT_SECRET: string;
    HASH_PEPPER: string;
    NODE_ENV: z.infer<typeof nodeEnvSchema>;
    ALLOWED_ORIGINS: string[];
    TRUST_PROXY: TrustProxySetting;
    STELLAR_RPC_URL: string;
    STELLAR_TX_RECONCILE_INTERVAL_MS: number;
    STELLAR_TX_RECONCILE_TIMEOUT_MS: number;
    STELLAR_TX_RECONCILE_BATCH_SIZE: number;
}

export function parseRuntimeConfig(
    sourceEnv: Record<string, string | undefined>
): RuntimeConfig {
    const parsed = baseConfigSchema.safeParse(sourceEnv);
    if (!parsed.success) {
        throw new Error(
            `Invalid environment variables: ${JSON.stringify(parsed.error.format())}`
        );
    }

    const data = parsed.data;
    const isProd = data.NODE_ENV === 'production' || data.NODE_ENV === 'prod';

    const allowedOrigins = parseAllowedOrigins(data.ALLOWED_ORIGINS, isProd);
    const trustProxy = parseTrustProxy(data.TRUST_PROXY);

    return {
        PORT: data.PORT,
        DATABASE_URL: data.DATABASE_URL,
        DATABASE_PORT: data.DATABASE_PORT,
        DATABASE_SSL: data.DATABASE_SSL,
        DATABASE_SSL_CA: data.DATABASE_SSL_CA,
        DATABASE_SSL_REJECT_UNAUTHORIZED: data.DATABASE_SSL_REJECT_UNAUTHORIZED,
        JWT_SECRET: data.JWT_SECRET || 'secret',
        HASH_PEPPER: data.HASH_PEPPER || '',
        NODE_ENV: data.NODE_ENV,
        ALLOWED_ORIGINS: allowedOrigins,
        TRUST_PROXY: trustProxy,
        STELLAR_RPC_URL: data.STELLAR_RPC_URL,
        STELLAR_TX_RECONCILE_INTERVAL_MS: data.STELLAR_TX_RECONCILE_INTERVAL_MS,
        STELLAR_TX_RECONCILE_TIMEOUT_MS: data.STELLAR_TX_RECONCILE_TIMEOUT_MS,
        STELLAR_TX_RECONCILE_BATCH_SIZE: data.STELLAR_TX_RECONCILE_BATCH_SIZE,
    };
}

export const config = parseRuntimeConfig(process.env);

const env = process.env;

/**
 * Application-level configuration derived from the validated environment.
 * Kept as the default export because existing modules (logger, errorHandler,
 * jwtAuth, platform entity, server bootstrap) consume `appConfigs.*` flags.
 */
const appConfigs = {
    isProd: ['prod', 'production'].includes(config.NODE_ENV),
    isDev: ['dev', 'development'].includes(config.NODE_ENV),
    isLocalDev: config.NODE_ENV === 'local_dev',
    isStaging: config.NODE_ENV === 'staging',
    isTestMode: ['test', 'testing'].includes(config.NODE_ENV),
    port: config.PORT,
    allowedOrigins: config.ALLOWED_ORIGINS,
    trustProxy: config.TRUST_PROXY,
    dbUrl: ['test', 'testing'].includes(config.NODE_ENV)
        ? env.TEST_DATABASE_URL
        : config.DATABASE_URL,
    dbName: env.DATABASE_NAME,
    dbConfigs: {
        DATABASE_URL: config.DATABASE_URL,
        DATABASE_NAME: env.DATABASE_NAME,
        DATABASE_HOST: env.DATABASE_HOST,
        DATABASE_PORT: String(config.DATABASE_PORT),
        DATABASE_USERNAME: env.DATABASE_USERNAME,
        DATABASE_PASSWORD: env.DATABASE_PASSWORD,
    },
    environment: config.NODE_ENV,
    authConfig: {
        saltRound: 10,
        jwtSecret: config.JWT_SECRET,
        hashPepper: config.HASH_PEPPER,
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
