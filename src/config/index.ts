import { z } from 'zod';

const configSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  DATABASE_PORT: z.coerce.number(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 chars"),
  HASH_PEPPER: z.string().min(16, "HASH_PEPPER must be at least 16 chars"),
  NODE_ENV: z
    .enum(['development', 'staging', 'production', 'test'])
    .default('development'),
  CHAIN_BACKEND: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(['starknet', 'soroban', 'mock']).optional(),
  ),
  SOROBAN_RPC_URL: z.string().optional(),
  STELLAR_NETWORK_PASSPHRASE: z.string().optional(),
  SOROBAN_SECRET_KEY: z.string().optional(),
  SOROBAN_CAMPAIGN_CONTRACT_ID: z.string().optional(),
}).superRefine((values, context) => {
  if (values.CHAIN_BACKEND !== 'soroban') return;

  const requiredSorobanValues = [
    ['SOROBAN_RPC_URL', values.SOROBAN_RPC_URL],
    ['STELLAR_NETWORK_PASSPHRASE', values.STELLAR_NETWORK_PASSPHRASE],
    ['SOROBAN_SECRET_KEY', values.SOROBAN_SECRET_KEY],
    ['SOROBAN_CAMPAIGN_CONTRACT_ID', values.SOROBAN_CAMPAIGN_CONTRACT_ID],
  ] as const;

  for (const [key, value] of requiredSorobanValues) {
    if (!value?.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: [key],
        message: `${key} is required when CHAIN_BACKEND=soroban`,
      });
    }
  }

  if (
    values.SOROBAN_RPC_URL &&
    !z.string().url().safeParse(values.SOROBAN_RPC_URL).success
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['SOROBAN_RPC_URL'],
      message: 'SOROBAN_RPC_URL must be a valid URL',
    });
  }
});

export const validateConfig = (environment: NodeJS.ProcessEnv) =>
  configSchema.safeParse(environment);

const _config = validateConfig(process.env);

if (!_config.success) {
  process.stderr.write(
    `? Invalid environment variables: ${JSON.stringify(_config.error.format())}\n`
  );
  process.exit(1);
}

export const config = _config.data;

const databaseUrl = new URL(config.DATABASE_URL);
const environment = config.NODE_ENV;

const appConfigs = {
  port: config.PORT,
  environment,
  isDev: environment === 'development',
  isLocalDev: process.env.LOCAL_DEV === 'true',
  isTestMode: environment === 'test',
  isProd: environment === 'production',
  isStaging: environment === 'staging',
  authConfig: { jwtSecret: config.JWT_SECRET },
  dbConfigs: {
    DATABASE_HOST: process.env.DATABASE_HOST ?? databaseUrl.hostname,
    DATABASE_PORT: process.env.DATABASE_PORT ?? config.DATABASE_PORT,
    DATABASE_USERNAME:
      process.env.DATABASE_USERNAME ?? decodeURIComponent(databaseUrl.username),
    DATABASE_PASSWORD:
      process.env.DATABASE_PASSWORD ?? decodeURIComponent(databaseUrl.password),
    DATABASE_NAME:
      process.env.DATABASE_NAME ?? databaseUrl.pathname.replace(/^\//, ''),
  },
  platformConfig: {
    name: process.env.PLATFORM_NAME ?? 'Fundable',
  },
};

export default appConfigs;
