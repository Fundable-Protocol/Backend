import { z } from "zod";

const rawConfigSchema = z.object({
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  DATABASE_PORT: z.coerce.number(),
  DATABASE_USERNAME: z.string().default(""),
  DATABASE_PASSWORD: z.string().default(""),
  DATABASE_NAME: z.string().optional(),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 chars"),
  HASH_PEPPER: z.string().min(16, "HASH_PEPPER must be at least 16 chars"),
  NODE_ENV: z.enum(["development", "staging", "production"]).default("development"),
});

export type Config = ReturnType<typeof loadConfig>;
export function loadConfig(environment: Record<string, string | undefined>) {
  const parsed = rawConfigSchema.safeParse(environment);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  const raw = parsed.data;
  const dbUrl = new URL(raw.DATABASE_URL);
  const databaseName = raw.DATABASE_NAME || dbUrl.pathname.replace(/^\//, "");
  const isDev = raw.NODE_ENV === "development";
  const isStaging = raw.NODE_ENV === "staging";
  const isProd = raw.NODE_ENV === "production";
  return {
    ...raw,
    port: raw.PORT,
    environment: raw.NODE_ENV,
    isDev,
    isLocalDev: isDev,
    isTestMode: false,
    isStaging,
    isProd,
    authConfig: { jwtSecret: raw.JWT_SECRET },
    platformConfig: { name: "Fundable" },
    dbConfigs: {
      DATABASE_HOST: dbUrl.hostname,
      DATABASE_PORT: String(raw.DATABASE_PORT),
      DATABASE_USERNAME: raw.DATABASE_USERNAME || decodeURIComponent(dbUrl.username),
      DATABASE_PASSWORD: raw.DATABASE_PASSWORD || decodeURIComponent(dbUrl.password),
      DATABASE_NAME: databaseName,
    },
  };
}
