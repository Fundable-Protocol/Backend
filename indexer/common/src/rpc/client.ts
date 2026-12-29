import { rpc } from "@stellar/stellar-sdk";
import { type IndexerConfig, config } from "../config/index.js";

const DEFAULT_EVENTS_PAGE_LIMIT = 100;
const DEFAULT_MAX_EVENT_PAGES = 100;

/**
 * Minimal structural interface matching the subset of `rpc.Server` used by
 * the event fetcher and health helpers, simplifying dependency injection and
 * unit testing without forcing casts.
 */
export interface SorobanRpcClientLike {
  getEvents: (request: rpc.Server.GetEventsRequest) => Promise<rpc.Api.GetEventsResponse>;
  getLatestLedger: () => Promise<rpc.Api.GetLatestLedgerResponse>;
  getHealth: () => Promise<rpc.Api.GetHealthResponse>;
}

export interface FetchContractEventsOptions {
  /** Contract IDs to filter events by (Soroban RPC `contract` event filter). */
  contractIds: string[];
  /** Inclusive starting ledger sequence for the initial request when `cursor` is omitted. */
  startLedger?: number;
  /** Optional inclusive upper ledger sequence bound; events above this ledger are excluded. */
  endLedger?: number;
  /** Optional pagination cursor from a previous `getEvents` response. */
  cursor?: string;
  /** Optional ScVal XDR topic filter matrix forwarded to Soroban RPC `filters[].topics`. */
  topics?: string[][];
  /** Page size passed to Soroban RPC `getEvents` (default: 100). */
  limit?: number;
  /** Safety ceiling on total pages fetched per invocation to prevent infinite loops (default: 100). */
  maxPages?: number;
  /** Optional Soroban RPC client override (defaults to `sorobanClient`). */
  client?: SorobanRpcClientLike;
}

export interface FetchContractEventsResult {
  events: rpc.Api.EventResponse[];
  cursor?: string | undefined;
  latestLedger: number;
  pagesFetched: number;
  hasMore: boolean;
}

export interface RpcHealthStatus {
  healthy: boolean;
  status: string;
  latestLedger?: number | undefined;
  oldestLedger?: number | undefined;
  ledgerRetentionWindow?: number | undefined;
  error?: string | undefined;
}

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
 * Accepts an explicit RPC URL, a validated {@link IndexerConfig}, or falls back
 * to `SOROBAN_RPC_URL` / default RPC configuration.
 */
export function createSorobanClient(
  rpcUrlOrConfig?: string | Pick<IndexerConfig, "sorobanRpcUrl">,
): rpc.Server {
  const rpcUrl =
    typeof rpcUrlOrConfig === "string"
      ? rpcUrlOrConfig
      : (rpcUrlOrConfig?.sorobanRpcUrl ?? process.env.SOROBAN_RPC_URL?.trim()) || config.RPC_URL;
  return new rpc.Server(rpcUrl);
}

export const sorobanClient = createSorobanClient();

/**
 * Fetches Soroban contract events across one or more paginated `getEvents` RPC
 * responses. Follows the Soroban RPC specification:
 * - Sends `startLedger` only when `cursor` is not provided; subsequent pages
 *   paginate exclusively via `cursor`.
 * - Applies `contractIds` (and optional ScVal `topics`) via a `contract` filter.
 * - Enforces optional `endLedger` bounds and guards against stalled cursors or
 *   unbounded pagination via `maxPages`.
 */
export async function fetchContractEvents(
  options: FetchContractEventsOptions,
): Promise<FetchContractEventsResult> {
  const {
    contractIds,
    startLedger,
    endLedger,
    cursor: initialCursor,
    topics,
    limit = DEFAULT_EVENTS_PAGE_LIMIT,
    maxPages = DEFAULT_MAX_EVENT_PAGES,
    client = sorobanClient,
  } = options;

  const normalizedContractIds = contractIds.map((id) => id.trim()).filter((id) => id.length > 0);

  if (normalizedContractIds.length === 0) {
    throw new Error("fetchContractEvents requires at least one contractId");
  }

  if (initialCursor === undefined && startLedger === undefined) {
    throw new Error("fetchContractEvents requires either startLedger or cursor");
  }

  if (startLedger !== undefined && (!Number.isInteger(startLedger) || startLedger < 1)) {
    throw new Error(`Invalid startLedger: ${startLedger}`);
  }

  if (endLedger !== undefined && (!Number.isInteger(endLedger) || endLedger < 1)) {
    throw new Error(`Invalid endLedger: ${endLedger}`);
  }

  if (startLedger !== undefined && endLedger !== undefined && endLedger < startLedger) {
    throw new Error(`endLedger (${endLedger}) must be >= startLedger (${startLedger})`);
  }

  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`Invalid limit: ${limit}`);
  }

  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new Error(`Invalid maxPages: ${maxPages}`);
  }

  const filter: NonNullable<rpc.Server.GetEventsRequest["filters"]>[number] = {
    type: "contract",
    contractIds: normalizedContractIds,
    ...(topics && topics.length > 0 ? { topics } : {}),
  };

  const collectedEvents: rpc.Api.EventResponse[] = [];
  let nextCursor = initialCursor;
  let lastCursor = initialCursor;
  let latestLedger = 0;
  let pagesFetched = 0;
  let hasMore = false;

  while (pagesFetched < maxPages) {
    const request: rpc.Server.GetEventsRequest =
      nextCursor !== undefined
        ? {
            cursor: nextCursor,
            filters: [filter],
            limit,
          }
        : {
            startLedger: startLedger as number,
            filters: [filter],
            limit,
          };

    const response = await client.getEvents(request);
    pagesFetched += 1;
    latestLedger = response.latestLedger;

    const pageEvents = response.events ?? [];
    let exceededEndLedger = false;

    for (const event of pageEvents) {
      if (endLedger !== undefined && event.ledger > endLedger) {
        exceededEndLedger = true;
        break;
      }
      collectedEvents.push(event);
    }

    const responseCursor =
      "cursor" in response && typeof response.cursor === "string"
        ? response.cursor
        : ((
            pageEvents[pageEvents.length - 1] as
              | (rpc.Api.EventResponse & { pagingToken?: string })
              | undefined
          )?.pagingToken ?? pageEvents[pageEvents.length - 1]?.id);
    if (responseCursor) {
      lastCursor = responseCursor;
    }

    if (exceededEndLedger || pageEvents.length === 0 || pageEvents.length < limit) {
      hasMore = false;
      break;
    }

    if (!responseCursor || responseCursor === nextCursor) {
      throw new Error("Soroban event pagination did not advance");
    }

    nextCursor = responseCursor;

    if (pagesFetched >= maxPages) {
      hasMore = true;
      break;
    }
  }

  return {
    events: collectedEvents,
    ...(lastCursor !== undefined ? { cursor: lastCursor } : {}),
    latestLedger,
    pagesFetched,
    hasMore,
  };
}

/**
 * Returns the latest ledger sequence number reported by the Soroban RPC node.
 */
export async function getLatestLedgerSequence(
  client: Pick<SorobanRpcClientLike, "getLatestLedger"> = sorobanClient,
): Promise<number> {
  const latest = await client.getLatestLedger();
  return latest.sequence;
}

/**
 * Probes the Soroban RPC node health endpoint and returns a structured status
 * payload without throwing on transient network or RPC failures.
 */
export async function checkRpcHealth(
  client: Pick<SorobanRpcClientLike, "getHealth"> = sorobanClient,
): Promise<RpcHealthStatus> {
  try {
    const health = (await client.getHealth()) as rpc.Api.GetHealthResponse & {
      latestLedger?: number;
      oldestLedger?: number;
      ledgerRetentionWindow?: number;
    };
    return {
      healthy: health.status === "healthy",
      status: health.status,
      ...(health.latestLedger !== undefined ? { latestLedger: health.latestLedger } : {}),
      ...(health.oldestLedger !== undefined ? { oldestLedger: health.oldestLedger } : {}),
      ...(health.ledgerRetentionWindow !== undefined
        ? { ledgerRetentionWindow: health.ledgerRetentionWindow }
        : {}),
    };
  } catch (error) {
    return {
      healthy: false,
      status: "unhealthy",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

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
