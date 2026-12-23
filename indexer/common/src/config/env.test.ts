import { describe, expect, test } from "vitest";

import { ConfigValidationError, DEFAULT_INDEXER_PORT, loadConfig } from "./env.js";

const validEnv = {
  INDEXER_DATABASE_URL: "postgres://postgres:postgres@localhost:5432/fundable_indexer",
  INDEXER_PORT: "4000",
  POLL_INTERVAL_MS: "5000",
  START_LEDGER: "1000",
  INDEXER_LOG_LEVEL: "debug",
} satisfies NodeJS.ProcessEnv;

describe("loadConfig", () => {
  test("returns typed values for a valid environment", () => {
    const config = loadConfig(validEnv);

    expect(config).toEqual({
      databaseUrl: "postgres://postgres:postgres@localhost:5432/fundable_indexer",
      port: 4000,
      pollIntervalMs: 5000,
      startLedger: 1000,
      logLevel: "debug",
      allowLedgerGap: false,
    });
  });

  test("defaults the log level and treats blank START_LEDGER as unset", () => {
    const config = loadConfig({
      INDEXER_DATABASE_URL: validEnv.INDEXER_DATABASE_URL,
      POLL_INTERVAL_MS: "5000",
      START_LEDGER: "",
    });

    expect(config.port).toBe(DEFAULT_INDEXER_PORT);
    expect(config.logLevel).toBe("info");
    expect(config.allowLedgerGap).toBe(false);
    expect(config.startLedger).toBeUndefined();
    expect("startLedger" in config).toBe(false);
  });

  test("parses ALLOW_LEDGER_GAP when explicitly enabled or disabled", () => {
    expect(loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: "true" }).allowLedgerGap).toBe(true);
    expect(loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: " TRUE " }).allowLedgerGap).toBe(true);
    expect(loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: "false" }).allowLedgerGap).toBe(false);
    expect(loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: "" }).allowLedgerGap).toBe(false);
  });

  test("fails with a clear error for an invalid ALLOW_LEDGER_GAP value", () => {
    expect(() => loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: "yes" })).toThrow(
      ConfigValidationError,
    );
    expect(() => loadConfig({ ...validEnv, ALLOW_LEDGER_GAP: "1" })).toThrow(
      /ALLOW_LEDGER_GAP must be "true" or "false"/,
    );
  });

  test("fails with a clear error when a required value is missing", () => {
    const { INDEXER_DATABASE_URL: _omitted, ...withoutUrl } = validEnv;

    expect(() => loadConfig(withoutUrl)).toThrow(ConfigValidationError);
    expect(() => loadConfig(withoutUrl)).toThrow(/INDEXER_DATABASE_URL is required/);
  });

  test("fails with a clear error for a non-numeric port", () => {
    expect(() => loadConfig({ ...validEnv, INDEXER_PORT: "not-a-number" })).toThrow(
      /INDEXER_PORT must be a positive integer/,
    );
  });

  test("fails with a clear error for an invalid database URL", () => {
    expect(() => loadConfig({ ...validEnv, INDEXER_DATABASE_URL: "not-a-url" })).toThrow(
      /INDEXER_DATABASE_URL must be a valid connection URL/,
    );
  });

  test("aggregates multiple problems into one error", () => {
    try {
      loadConfig({ INDEXER_PORT: "abc", POLL_INTERVAL_MS: "xyz" });
      throw new Error("expected loadConfig to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const issues = (error as ConfigValidationError).issues;
      expect(issues).toContain("INDEXER_DATABASE_URL is required");
      expect(issues).toContain("INDEXER_PORT must be a positive integer");
      expect(issues).toContain("POLL_INTERVAL_MS must be a positive integer");
    }
  });
});
