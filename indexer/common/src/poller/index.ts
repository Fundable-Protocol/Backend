import type { HandlerRegistry } from "../handlers/registry.js";
import type { SorobanEventInput } from "../handlers/types.js";
import type { IndexerMetrics } from "../server/metrics.js";

export interface PollerOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  metrics?: IndexerMetrics;
}

export interface PollResult {
  success: boolean;
  error?: Error;
  lastProcessedLedger?: number;
}

export class SorobanPoller {
  private maxRetries: number;
  private retryDelayMs: number;
  private maxRetryDelayMs: number;
  private metrics: IndexerMetrics | undefined;
  private isRunning = false;

  constructor(options: PollerOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 30000;
    this.metrics = options.metrics;
  }

  /**
   * Utility to wait for a given amount of time.
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Computes the backoff delay for a given attempt (1-based) using capped
   * exponential backoff with full jitter, clamped to [0, maxRetryDelayMs].
   */
  private computeBackoffDelay(attempt: number): number {
    const exponential = this.retryDelayMs * Math.pow(2, Math.max(0, attempt - 1));
    const capped = Math.min(exponential, this.maxRetryDelayMs);
    // Full jitter: random value in [0, capped]
    const jittered = Math.random() * capped;
    return Math.max(0, Math.min(Math.floor(jittered), this.maxRetryDelayMs));
  }

  /**
   * Executes a block of logic with retry for transient RPC errors.
   */
  public async withRetry<T>(operation: () => Promise<T>): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await operation();
      } catch (error) {
        attempt++;
        const transient = this.isTransientError(error);
        if (!transient) {
          console.error(
            JSON.stringify({
              level: "error",
              component: "SorobanPoller",
              event: "retry_aborted_non_transient",
              attempt,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          throw error;
        }
        if (attempt > this.maxRetries) {
          console.error(
            JSON.stringify({
              level: "error",
              component: "SorobanPoller",
              event: "retries_exhausted",
              attempt,
              maxRetries: this.maxRetries,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          throw error;
        }
        this.metrics?.recordRetry();
        const delayMs = this.computeBackoffDelay(attempt);
        console.warn(
          JSON.stringify({
            level: "warn",
            component: "SorobanPoller",
            event: "retry_scheduled",
            attempt,
            maxRetries: this.maxRetries,
            delayMs,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        await this.delay(delayMs);
      }
    }
  }

  /**
   * Determines if an error is transient and should be retried.
   */
  private isTransientError(error: unknown): boolean {
    const parts: string[] = [];
    if (error instanceof Error) {
      parts.push(error.message);
    } else {
      parts.push(String(error));
    }

    if (error && typeof error === "object") {
      const record = error as Record<string, unknown>;
      for (const key of ["code", "status", "statusCode", "name"]) {
        const value = record[key];
        if (value !== undefined && value !== null) {
          parts.push(String(value));
        }
      }
      const cause = record["cause"];
      if (cause instanceof Error) {
        parts.push(cause.message);
      } else if (cause !== undefined && cause !== null) {
        parts.push(String(cause));
      }
    }

    const haystack = parts.join(" ").toLowerCase();

    const transientPatterns = [
      "timeout",
      "timed out",
      "etimedout",
      "econnreset",
      "econnrefused",
      "rate limit",
      "rate_limit",
      "ratelimit",
      "too many requests",
      "429",
      "502",
      "503",
      "504",
      "-32029",
    ];

    return transientPatterns.some((pattern) => haystack.includes(pattern));
  }

  /**
   * Dispatch one event through a handler registry, throwing
   * `HandlerFailedError` when any handler returns `{ ok: false }`.
   * Pass this (bound) as `processEvent` to {@link processLedgerRange} so a
   * failed handler halts processing and the cursor is not advanced past
   * the failed event. The error's `retriable` flag distinguishes failures
   * worth retrying from permanent ones.
   */
  public async dispatchEvent(
    registry: HandlerRegistry,
    event: SorobanEventInput,
  ): Promise<void> {
    await registry.dispatchOrThrow(event);
  }

  /**
   * Processes a ledger range. Returns success=true if processing completes,
   * otherwise returns an error and the operation stops without advancing cursor.
   */
  public async processLedgerRange<TEvent = unknown>(
    startLedger: number,
    endLedger: number,
    fetchEvents: (start: number, end: number) => Promise<TEvent[]>,
    processEvent: (event: TEvent) => Promise<void>,
    updateCursor: (ledger: number) => Promise<void>,
  ): Promise<PollResult> {
    try {
      // 1. Fetch events with retry logic for RPC
      const events = await this.withRetry(() => fetchEvents(startLedger, endLedger));

      // 2. Process events sequentially
      for (const event of events) {
        // If a handler fails, it throws, skipping the updateCursor step
        await processEvent(event);
        this.metrics?.recordEventProcessed();
      }

      // 3. Update cursor ONLY if all events in the range succeeded
      await updateCursor(endLedger);
      console.debug(
        JSON.stringify({
          level: "debug",
          component: "SorobanPoller",
          event: "range_completed",
          startLedger,
          endLedger,
          eventCount: events.length,
        }),
      );
      this.metrics?.recordPollSuccess(endLedger);
      return { success: true, lastProcessedLedger: endLedger };
    } catch (error) {
      // Return the error to surface it. Cursor is intentionally not advanced.
      console.error(
        JSON.stringify({
          level: "error",
          component: "SorobanPoller",
          event: "range_failed",
          startLedger,
          endLedger,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}
