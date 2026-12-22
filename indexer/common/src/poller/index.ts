import type { HandlerRegistry } from "../handlers/registry.js";
import type { SorobanEventInput } from "../handlers/types.js";
import type { IndexerMetrics } from "../server/metrics.js";

export interface PollerOptions {
  maxRetries?: number;
  retryDelayMs?: number;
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
  private metrics: IndexerMetrics | undefined;
  private isRunning = false;

  constructor(options: PollerOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
    this.metrics = options.metrics;
  }

  /**
   * Utility to wait for a given amount of time.
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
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
        if (attempt > this.maxRetries || !this.isTransientError(error)) {
          throw error;
        }
        this.metrics?.recordRetry();
        await this.delay(this.retryDelayMs);
      }
    }
  }

  /**
   * Determines if an error is transient and should be retried.
   */
  private isTransientError(error: unknown): boolean {
    // Basic transient error checking - expand based on specific RPC error formats
    const message = error instanceof Error ? error.message : String(error);
    return (
      message.includes("timeout") ||
      message.includes("rate limit") ||
      message.includes("ECONNRESET") ||
      message.includes("503") ||
      message.includes("504") ||
      message.includes("502")
    );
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
      this.metrics?.recordPollSuccess(endLedger);
      return { success: true, lastProcessedLedger: endLedger };
    } catch (error) {
      // Return the error to surface it. Cursor is intentionally not advanced.
      return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}
