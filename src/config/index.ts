import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  DATABASE_PORT: z.coerce.number(),
  // Optional PostgreSQL SSL settings; parsed/validated in
  // src/config/persistence/database-ssl.ts.
  DATABASE_SSL: z.string().optional(),
  DATABASE_SSL_CA: z.string().optional(),
  DATABASE_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 chars"),
  HASH_PEPPER: z.string().min(16, "HASH_PEPPER must be at least 16 chars"),
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  STELLAR_RPC_URL: z.string().url().default('https://soroban-testnet.stellar.org'),
  STELLAR_TX_RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
  STELLAR_TX_RECONCILE_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  STELLAR_TX_RECONCILE_BATCH_SIZE: z.coerce.number().int().positive().default(50),
});

const _config = configSchema.safeParse(process.env);

if (!_config.success) {
  process.stderr.write(
    `${JSON.stringify({
      level: 'error',
      event: 'config.invalid_environment',
      errors: _config.error.format(),
    })}\n`
  );
  process.exit(1);
}

export const config = _config.data;

/**
 * Application-level configuration derived from the validated environment.
 * Kept as the default export because existing modules (logger, errorHandler,
 * jwtAuth, platform entity, server bootstrap) consume `appConfigs.*` flags.
 */
const appConfigs = {
  isProd: config.NODE_ENV === 'production',
  isDev: config.NODE_ENV === 'development',
  isLocalDev: false as boolean,
  isStaging: config.NODE_ENV === 'staging',
  isTestMode: false as boolean,
  port: config.PORT,
  environment: config.NODE_ENV,
  dbConfigs: {
    DATABASE_URL: config.DATABASE_URL,
    DATABASE_NAME: process.env.DATABASE_NAME,
    DATABASE_HOST: process.env.DATABASE_HOST,
    DATABASE_PORT: config.DATABASE_PORT,
    DATABASE_USERNAME: process.env.DATABASE_USERNAME,
    DATABASE_PASSWORD: process.env.DATABASE_PASSWORD,
  },
  authConfig: {
    saltRound: 10,
    jwtSecret: config.JWT_SECRET,
    hashPepper: config.HASH_PEPPER,
    sessionLifeSpan: '2 days',
    maxInactivity: '4 hours',
  },
  platformConfig: {
    name: 'fundable-server',
    description: process.env.PLATFORM_DESCRIPTION ?? '',
  },
};

export default appConfigs;
