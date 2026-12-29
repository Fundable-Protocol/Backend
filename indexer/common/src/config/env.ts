import { StrKey } from "@stellar/stellar-sdk";
import { z } from "zod";

export const DEFAULT_SOROBAN_RPC_URL = "https://soroban-testnet.stellar.org";
export const DEFAULT_STELLAR_NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";

/**
 * Runtime configuration for the indexer.
 *
 * Values originate from environment variables (see `.env.example` under
 * "Soroban indexer") and are validated once at startup. Downstream code —
 * database, poller, and the future API — should depend on this typed shape
 * rather than reading `process.env` directly.
 */
export interface IndexerConfig {
  /** Postgres connection string, e.g. `postgres://user:pass@host:5432/db`. */
  readonly databaseUrl: string;
  /** HTTP port the indexer/API listens on. */
  readonly port: number;
  /** Delay between ledger polls, in milliseconds. */
  readonly pollIntervalMs: number;
  /** Optional ledger to start indexing from; omit to resume from the cursor. */
  readonly startLedger?: number;
  /**
   * When true, clamp a start ledger older than the Soroban RPC `oldestLedger`
   * forward to `oldestLedger` (with a loud warning) instead of failing fast.
   * Defaults to `false` so ledgers are never skipped silently.
   */
  readonly allowLedgerGap: boolean;
  /** Logging verbosity. */
  readonly logLevel: "error" | "warn" | "info" | "debug";
  /** Soroban RPC endpoint URL. */
  readonly sorobanRpcUrl: string;
  /** Stellar network passphrase, e.g. `Test SDF Network ; September 2015`. */
  readonly stellarNetworkPassphrase: string;
  /** Validated Soroban contract IDs (`C...` Stellar strkey format) for streams. */
  readonly streamsContractIds: readonly string[];
  /** Validated Soroban contract IDs (`C...` Stellar strkey format) for distributions. */
  readonly distributionsContractIds: readonly string[];
}

export interface LoadConfigOptions {
  /**
   * Optional indexer mode. When set to `"streams"` or `"distributions"`,
   * the corresponding contract ID list is required to be non-empty.
   */
  readonly mode?: "streams" | "distributions";
}

/** Default HTTP port used when `INDEXER_PORT` is unset. */
export const DEFAULT_INDEXER_PORT = 4000;

/** A positive integer parsed from an environment string. */
const positiveIntFromString = z
  .string()
  .trim()
  .min(1, "must not be empty")
  .regex(/^\d+$/, "must be a positive integer")
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => Number.isSafeInteger(value), "must be a safe integer");

/** Comma-separated Soroban contract IDs (`C...` Stellar strkey format). */
/** A boolean flag parsed strictly from "true" or "false" (case-insensitive). */
const booleanFromString = z
  .string()
  .trim()
  .transform((value) => value.toLowerCase())
  .refine((value) => value === "true" || value === "false", 'must be "true" or "false"')
  .transform((value) => value === "true");

const contractIdListFromString = z
  .string()
  .optional()
  .transform((value, ctx): string[] => {
    if (value === undefined) {
      return [];
    }

    const ids = value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    const invalidIds = ids.filter((id) => !StrKey.isValidContract(id));
    if (invalidIds.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `contains invalid Soroban contract ID(s): ${invalidIds.join(", ")} (expected C... Stellar strkey format)`,
      });
      return z.NEVER;
    }

    return ids;
  });

const configSchema = z.object({
  INDEXER_DATABASE_URL: z
    .string({ required_error: "is required" })
    .trim()
    .min(1, "is required")
    .url("must be a valid connection URL"),
  INDEXER_PORT: positiveIntFromString.optional().default(String(DEFAULT_INDEXER_PORT)),
  POLL_INTERVAL_MS: positiveIntFromString,
  START_LEDGER: positiveIntFromString.optional(),
  ALLOW_LEDGER_GAP: booleanFromString.optional(),
  INDEXER_LOG_LEVEL: z.enum(["error", "warn", "info", "debug"]).optional().default("info"),
  SOROBAN_RPC_URL: z
    .string()
    .trim()
    .url("must be a valid URL")
    .optional()
    .default(DEFAULT_SOROBAN_RPC_URL),
  STELLAR_NETWORK_PASSPHRASE: z
    .string()
    .trim()
    .min(1, "must not be empty")
    .optional()
    .default(DEFAULT_STELLAR_NETWORK_PASSPHRASE),
  STREAMS_CONTRACT_IDS: contractIdListFromString,
  DISTRIBUTIONS_CONTRACT_IDS: contractIdListFromString,
});

/**
 * Raised when one or more environment variables are missing or invalid.
 * The message lists every problem so misconfiguration can be fixed in one pass.
 */
export class ConfigValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid indexer configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`);
    this.name = "ConfigValidationError";
  }
}

/**
 * Validate environment variables and return a typed {@link IndexerConfig}.
 *
 * Treats empty strings as absent so that a blank `START_LEDGER=` in an env file
 * is interpreted as "unset" rather than an invalid number.
 *
 * @throws {ConfigValidationError} if required values are missing or malformed.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  options?: LoadConfigOptions,
): IndexerConfig {
  const normalized: Record<string, string | undefined> = {};
  for (const key of [
    "INDEXER_DATABASE_URL",
    "INDEXER_PORT",
    "POLL_INTERVAL_MS",
    "START_LEDGER",
    "ALLOW_LEDGER_GAP",
    "INDEXER_LOG_LEVEL",
    "SOROBAN_RPC_URL",
    "STELLAR_NETWORK_PASSPHRASE",
    "STREAMS_CONTRACT_IDS",
    "DISTRIBUTIONS_CONTRACT_IDS",
  ]) {
    const value = env[key];
    normalized[key] = value === undefined || value.trim() === "" ? undefined : value;
  }

  const result = configSchema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const key = issue.path.join(".") || "config";
      return `${key} ${issue.message}`;
    });
    throw new ConfigValidationError(issues);
  }

  const parsed = result.data;

  const modeIssues: string[] = [];
  if (options?.mode === "streams" && parsed.STREAMS_CONTRACT_IDS.length === 0) {
    modeIssues.push("STREAMS_CONTRACT_IDS must contain at least one contract ID in streams mode");
  }
  if (options?.mode === "distributions" && parsed.DISTRIBUTIONS_CONTRACT_IDS.length === 0) {
    modeIssues.push(
      "DISTRIBUTIONS_CONTRACT_IDS must contain at least one contract ID in distributions mode",
    );
  }
  if (modeIssues.length > 0) {
    throw new ConfigValidationError(modeIssues);
  }

  const config: IndexerConfig = {
    databaseUrl: parsed.INDEXER_DATABASE_URL,
    port: parsed.INDEXER_PORT,
    pollIntervalMs: parsed.POLL_INTERVAL_MS,
    logLevel: parsed.INDEXER_LOG_LEVEL,
    allowLedgerGap: parsed.ALLOW_LEDGER_GAP ?? false,
    sorobanRpcUrl: parsed.SOROBAN_RPC_URL,
    stellarNetworkPassphrase: parsed.STELLAR_NETWORK_PASSPHRASE,
    streamsContractIds: parsed.STREAMS_CONTRACT_IDS,
    distributionsContractIds: parsed.DISTRIBUTIONS_CONTRACT_IDS,
    ...(parsed.START_LEDGER !== undefined ? { startLedger: parsed.START_LEDGER } : {}),
  };

  return config;
}

/**
 * Resolve the validated Postgres connection string for TypeORM.
 *
 * Convenience wrapper around {@link loadConfig} so the data source can obtain
 * a typed `databaseUrl` without duplicating validation logic.
 *
 * @throws {ConfigValidationError} if the environment is missing or malformed.
 */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return loadConfig(env).databaseUrl;
}
