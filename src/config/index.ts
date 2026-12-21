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
});

const _config = configSchema.safeParse(process.env);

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
