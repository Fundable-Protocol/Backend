import { StrKey } from "@stellar/stellar-sdk";
import { describe, expect, test } from "vitest";

const CONTRACT_A = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const CONTRACT_B = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const CONTRACT_C = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

import {
  ConfigValidationError,
  DEFAULT_INDEXER_PORT,
  DEFAULT_SOROBAN_RPC_URL,
  DEFAULT_STELLAR_NETWORK_PASSPHRASE,
  loadConfig,
} from "./env.js";

const validEnv = {
  INDEXER_DATABASE_URL: "postgres://postgres:postgres@localhost:5432/fundable_indexer",
  INDEXER_PORT: "4000",
  POLL_INTERVAL_MS: "5000",
  START_LEDGER: "1000",
  INDEXER_LOG_LEVEL: "debug",
  SOROBAN_RPC_URL: "https://soroban-mainnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Public Global Stellar Network ; September 2015",
  STREAMS_CONTRACT_IDS: ` ${CONTRACT_A} , ${CONTRACT_B} `,
  DISTRIBUTIONS_CONTRACT_IDS: CONTRACT_C,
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
      sorobanRpcUrl: "https://soroban-mainnet.stellar.org",
      stellarNetworkPassphrase: "Public Global Stellar Network ; September 2015",
      streamsContractIds: [CONTRACT_A, CONTRACT_B],
      distributionsContractIds: [CONTRACT_C],
    });
  });

  test("defaults optional fields and treats blank START_LEDGER and contract lists as unset/empty", () => {
    const config = loadConfig({
      INDEXER_DATABASE_URL: validEnv.INDEXER_DATABASE_URL,
      POLL_INTERVAL_MS: "5000",
      START_LEDGER: "",
      STREAMS_CONTRACT_IDS: "   ",
      DISTRIBUTIONS_CONTRACT_IDS: "",
    });

    expect(config.port).toBe(DEFAULT_INDEXER_PORT);
    expect(config.logLevel).toBe("info");
    expect(config.allowLedgerGap).toBe(false);
    expect(config.startLedger).toBeUndefined();
    expect("startLedger" in config).toBe(false);
    expect(config.sorobanRpcUrl).toBe(DEFAULT_SOROBAN_RPC_URL);
    expect(config.stellarNetworkPassphrase).toBe(DEFAULT_STELLAR_NETWORK_PASSPHRASE);
    expect(config.streamsContractIds).toEqual([]);
    expect(config.distributionsContractIds).toEqual([]);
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

  test("fails with a clear error for an invalid SOROBAN_RPC_URL", () => {
    expect(() => loadConfig({ ...validEnv, SOROBAN_RPC_URL: "not-a-url" })).toThrow(
      /SOROBAN_RPC_URL must be a valid URL/,
    );
  });

  test("rejects malformed Soroban contract IDs with clear errors", () => {
    expect(() =>
      loadConfig({ ...validEnv, STREAMS_CONTRACT_IDS: `${CONTRACT_A}, INVALID_ID` }),
    ).toThrow(/STREAMS_CONTRACT_IDS contains invalid Soroban contract ID\(s\): INVALID_ID/);

    expect(() =>
      loadConfig({
        ...validEnv,
        DISTRIBUTIONS_CONTRACT_IDS: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      }),
    ).toThrow(/DISTRIBUTIONS_CONTRACT_IDS contains invalid Soroban contract ID\(s\):/);
  });

  test("enforces non-empty contract ID lists when mode is specified", () => {
    const emptyContractsEnv = {
      ...validEnv,
      STREAMS_CONTRACT_IDS: "",
      DISTRIBUTIONS_CONTRACT_IDS: "",
    };

    expect(() => loadConfig(emptyContractsEnv, { mode: "streams" })).toThrow(
      /STREAMS_CONTRACT_IDS must contain at least one contract ID in streams mode/,
    );
    expect(() => loadConfig(emptyContractsEnv, { mode: "distributions" })).toThrow(
      /DISTRIBUTIONS_CONTRACT_IDS must contain at least one contract ID in distributions mode/,
    );
  });

  test("aggregates multiple problems into one error", () => {
    try {
      loadConfig({
        INDEXER_PORT: "abc",
        POLL_INTERVAL_MS: "xyz",
        SOROBAN_RPC_URL: "not-a-url",
        STREAMS_CONTRACT_IDS: "BAD_CONTRACT",
      });
      throw new Error("expected loadConfig to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const issues = (error as ConfigValidationError).issues;
      expect(issues).toContain("INDEXER_DATABASE_URL is required");
      expect(issues).toContain("INDEXER_PORT must be a positive integer");
      expect(issues).toContain("POLL_INTERVAL_MS must be a positive integer");
      expect(issues).toContain("SOROBAN_RPC_URL must be a valid URL");
      expect(
        issues.some((issue) =>
          issue.includes(
            "STREAMS_CONTRACT_IDS contains invalid Soroban contract ID(s): BAD_CONTRACT",
          ),
        ),
      ).toBe(true);
    }
  });
});
