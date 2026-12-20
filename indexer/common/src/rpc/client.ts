import { rpc } from "@stellar/stellar-sdk";
import { config } from "../config/index.js";

/**
 * Minimal client interface required for querying Soroban RPC health metadata.
 * Satisfied by `@stellar/stellar-sdk`'s `rpc.Server` as well as test doubles.
 */
export interface SorobanHealthClient {
  getHealth(): Promise<unknown>;
}

/**
 * Validated subset of fields returned by Soroban RPC's `getHealth` method.
 *
 * `@stellar/stellar-sdk` v12 types only declare `{ status: "healthy" }`,
 * whereas Soroban RPC also returns `oldestLedger`, `latestLedger`, and
 * `ledgerRetentionWindow`.
 */
export interface SorobanHealthStatus {
  readonly status: string;
  readonly oldestLedger: number;
  readonly latestLedger?: number;
  readonly ledgerRetentionWindow?: number;
}

function parsePositiveSafeInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  return undefined;
}

function parseNonNegativeSafeInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  return undefined;
}

/**
 * Creates and configures a Soroban Server instance.
 * Reads the RPC URL from the validated configuration.
 */
export function createSorobanClient(rpcUrl: string = config.RPC_URL): rpc.Server {
  return new rpc.Server(rpcUrl);
}

export const sorobanClient = createSorobanClient();

/**
 * Queries Soroban RPC `getHealth` and validates the returned retention metadata,
 * including `oldestLedger`.
 *
 * @throws {Error} if the RPC reports an unhealthy status or omits a valid `oldestLedger`.
 */
export async function getRpcHealth(
  client: SorobanHealthClient = sorobanClient,
): Promise<SorobanHealthStatus> {
  const response = await client.getHealth();
  if (typeof response !== "object" || response === null) {
    throw new Error("Soroban RPC getHealth returned an invalid response.");
  }

  const record = response as Record<string, unknown>;
  const status = typeof record.status === "string" ? record.status : undefined;
  if (status === undefined) {
    throw new Error("Soroban RPC getHealth response is missing status.");
  }
  if (status !== "healthy") {
    throw new Error(`Soroban RPC is not healthy (status: ${status}).`);
  }

  const oldestLedger = parsePositiveSafeInteger(record.oldestLedger);
  if (oldestLedger === undefined) {
    throw new Error(
      "Soroban RPC getHealth response is missing a valid oldestLedger; cannot verify ledger retention window.",
    );
  }

  const latestLedger = parsePositiveSafeInteger(record.latestLedger);
  const ledgerRetentionWindow = parseNonNegativeSafeInteger(record.ledgerRetentionWindow);

  return {
    status,
    oldestLedger,
    ...(latestLedger !== undefined ? { latestLedger } : {}),
    ...(ledgerRetentionWindow !== undefined ? { ledgerRetentionWindow } : {}),
  };
}

/**
 * Convenience helper that returns the RPC's `oldestLedger` from `getHealth`.
 */
export async function getRpcOldestLedger(
  client: SorobanHealthClient = sorobanClient,
): Promise<number> {
  const health = await getRpcHealth(client);
  return health.oldestLedger;
}
