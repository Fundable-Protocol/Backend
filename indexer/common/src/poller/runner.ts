import { type rpc, scValToNative } from "@stellar/stellar-sdk";
import type { HandlerResult, SorobanEventInput } from "../handlers/types.js";
import {
  type FetchContractEventsResult,
  fetchContractEvents,
  getLatestLedgerSequence,
} from "../rpc/client.js";
import { type PollResult, SorobanPoller } from "./index.js";

/** The cursor is the last fully processed ledger, inclusive. */
export interface PollCursorStore {
  getCursor(source: string, domain: string): Promise<{ lastLedgerSeq: bigint | null } | null>;
  initializeCursor(
    source: string,
    domain: string,
    lastLedgerSeq: bigint,
  ): Promise<{ lastLedgerSeq: bigint | null }>;
  updateCursor(source: string, domain: string, lastLedgerSeq: bigint): Promise<unknown>;
}

export interface EventPollingOptions {
  source: string;
  domain: string;
  contractIds: string[];
  cursorStore: PollCursorStore;
  registry: { dispatch(event: SorobanEventInput): Promise<HandlerResult[]> };
  /** Required when no cursor has been initialized. This ledger is included. */
  startLedger?: number;
  batchSize?: number;
  fetchEvents?: (start: number, end: number) => Promise<FetchContractEventsResult>;
  getLatestLedger?: () => Promise<number>;
  poller?: SorobanPoller;
}

function assertLedger(ledger: number, name: string): void {
  if (!Number.isSafeInteger(ledger) || ledger < 1 || ledger > 4294967295) {
    throw new Error(`Invalid ${name}: ${ledger}`);
  }
}

/** Decode the RPC representation for the registered domain handlers. */
export function toSorobanEventInput(event: rpc.Api.EventResponse): SorobanEventInput {
  const contractId = event.contractId?.contractId();
  if (!contractId) throw new Error(`Contract ID missing for event ${event.id}`);
  const value: unknown = scValToNative(event.value);
  const data =
    value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Map)
      ? { transactionHash: event.txHash, ...value }
      : value;
  return {
    contractId,
    ledger: event.ledger,
    ledgerClosedAt: event.ledgerClosedAt,
    topic: event.topic.map((topic) => {
      const native: unknown = scValToNative(topic);
      return typeof native === "string" ? native : topic.toXDR("base64");
    }),
    data,
    id: event.id,
    pagingToken:
      (event as rpc.Api.EventResponse & { pagingToken?: string }).pagingToken ?? event.id,
  };
}

/** Runs one bounded range at a time. Failed ranges are retried from the stored cursor. */
export class EventPollingRunner {
  private readonly poller: SorobanPoller;
  private readonly batchSize: number;
  private readonly fetchEvents: NonNullable<EventPollingOptions["fetchEvents"]>;
  private readonly getLatestLedger: () => Promise<number>;
  private polling = false;
  private running = false;

  constructor(private readonly options: EventPollingOptions) {
    if (!options.source.trim() || !options.domain.trim())
      throw new Error("source and domain are required");
    if (!options.contractIds.some((id) => id.trim()))
      throw new Error("At least one contract ID is required");
    if (options.startLedger !== undefined) assertLedger(options.startLedger, "startLedger");
    this.batchSize = options.batchSize ?? 100;
    if (!Number.isSafeInteger(this.batchSize) || this.batchSize < 1)
      throw new Error("Invalid batchSize");
    this.poller = options.poller ?? new SorobanPoller();
    this.fetchEvents =
      options.fetchEvents ??
      ((start, end) =>
        fetchContractEvents({
          contractIds: options.contractIds,
          startLedger: start,
          endLedger: end,
        }));
    this.getLatestLedger = options.getLatestLedger ?? getLatestLedgerSequence;
  }

  async pollOnce(): Promise<PollResult> {
    if (this.polling) return { success: false, error: new Error("Poll already in progress") };
    this.polling = true;
    try {
      const { source, domain, cursorStore, startLedger, registry, contractIds } = this.options;
      let cursor = await cursorStore.getCursor(source, domain);
      if (!cursor) {
        if (startLedger === undefined) throw new Error("startLedger is required for a new cursor");
        cursor = await cursorStore.initializeCursor(source, domain, BigInt(startLedger - 1));
      }
      const stored = cursor.lastLedgerSeq;
      if (stored === null && startLedger === undefined) {
        throw new Error("startLedger is required for an empty cursor");
      }
      if (stored !== null && (stored < 0n || stored > 4294967295n))
        throw new Error("Invalid stored ledger");
      const start = stored === null ? (startLedger as number) : Number(stored) + 1;
      const latest = await this.poller.withRetry(this.getLatestLedger);
      assertLedger(latest, "latest ledger");
      if (start > latest) {
        return {
          success: true,
          ...(stored !== null ? { lastProcessedLedger: Number(stored) } : {}),
        };
      }
      const end = Math.min(latest, start + this.batchSize - 1);
      return await this.poller.processLedgerRange(
        start,
        end,
        async (from, to) => {
          const result = await this.fetchEvents(from, to);
          if (result.hasMore || result.latestLedger < to)
            throw new Error("Incomplete Soroban event range");
          for (const event of result.events) {
            if (event.ledger < from || event.ledger > to)
              throw new Error("Event outside requested ledger range");
          }
          return result.events;
        },
        async (event) => {
          if (event.type !== "contract" || !event.inSuccessfulContractCall) return;
          const input = toSorobanEventInput(event);
          if (!contractIds.includes(input.contractId)) throw new Error("Unexpected contract ID");
          const results = await registry.dispatch(input);
          const failure = results.find((result) => !result.ok);
          if (failure && !failure.ok) throw new Error(`Handler failed: ${failure.error}`);
        },
        async (ledger) => {
          await cursorStore.updateCursor(source, domain, BigInt(ledger));
        },
      );
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    } finally {
      this.polling = false;
    }
  }

  /** Poll until aborted. Errors are reported and the same range is retried next interval. */
  async run(options: {
    intervalMs: number;
    signal: AbortSignal;
    onError: (error: Error) => void;
  }): Promise<void> {
    if (!Number.isSafeInteger(options.intervalMs) || options.intervalMs < 1)
      throw new Error("Invalid intervalMs");
    if (this.running) throw new Error("Polling loop already running");
    this.running = true;
    try {
      while (!options.signal.aborted) {
        const result = await this.pollOnce();
        if (!result.success && result.error) options.onError(result.error);
        if (!options.signal.aborted) await waitForInterval(options.intervalMs, options.signal);
      }
    } finally {
      this.running = false;
    }
  }
}

function waitForInterval(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
