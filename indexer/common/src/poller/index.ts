import type { HandlerRegistry } from "../handlers/registry.js";
import type { SorobanEventInput } from "../handlers/types.js";
import { type StructuredLogger, logger as defaultLogger } from "../logger/index.js";
import type { IndexerMetrics } from "../server/metrics.js";

export interface PollerOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  /** Apply full jitter to the backoff delay (default: true). */
  jitter?: boolean;
  metrics?: IndexerMetrics;
  logger?: StructuredLogger;
}

export interface PollResult {
  success: boolean;
  error?: Error;
  lastProcessedLedger?: number;
}

/** Error thrown when the start ledger is outside the RPC retention window. */
export class LedgerRetentionError extends Error {
  readonly startLedger: number;
  readonly oldestLedger: number;
  readonly latestLedger: number;

  constructor(startLedger: number, oldestLedger: number, latestLedger: number) {
    super(
      `Start ledger ${startLedger} is older than the oldest ledger retained by the RPC (${oldestLedger}); latest ledger is ${latestLedger}. Events in [${startLedger}, ${oldestLedger - 1}] are no longer available from this RPC and would be missed. Reset the start ledger to at least ${oldestLedger} or use an RPC/archival source that retains the requested range.`,
    );
    this.name = "LedgerRetentionError";
    this.startLedger = startLedger;
    this.oldestLedger = oldestLedger;
    this.latestLedger = latestLedger;
  }
}

export class SorobanPoller {
  private maxRetries: number;
  private retryDelayMs: number;
  private maxRetryDelayMs: number;
  private jitter: boolean;
  private metrics: IndexerMetrics | undefined;
  private logger: StructuredLogger;
  private stopped = false;
  private inFlightRange: Promise<PollResult> | null = null;
  private loopPromise: Promise<void> | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeSleep: (() => void) | null = null;

  constructor(options: PollerOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 30000;
    this.jitter = options.jitter ?? true;
    this.metrics = options.metrics;
    this.logger = options.logger ?? defaultLogger;
  }

  public isStopped(): boolean {
    return this.stopped;
  }

  /**
   * Gracefully stop the poller.
   *
   * Prevents any new ledger range from starting, wakes any pending poll sleep,
   * and waits for the currently executing range (if any) to complete before resolving.
   */
  public async stop(): Promise<void> {
    this.stopped = true;
    this.clearSleep();

    if (this.inFlightRange) {
      await this.inFlightRange;
    }
    if (this.loopPromise) {
      await this.loopPromise;
    }
  }

  /**
   * Continuously execute `tick` every `pollIntervalMs` until `stop()` is called.
   */
  public start(tick: () => Promise<PollResult>, pollIntervalMs: number): Promise<void> {
    if (this.loopPromise) {
      return this.loopPromise;
    }

    const run = async (): Promise<void> => {
      while (!this.stopped) {
        await tick();
        if (this.stopped) {
          break;
        }
        await this.interruptibleDelay(pollIntervalMs);
      }
    };

    const promise = run().finally(() => {
      if (this.loopPromise === promise) {
        this.loopPromise = null;
      }
    });
    this.loopPromise = promise;
    return promise;
  }

  /**
   * Utility to wait for a given amount of time.
   */
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private interruptibleDelay(ms: number): Promise<void> {
    if (this.stopped) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.wakeSleep = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.wakeSleep = null;
        resolve();
      }, ms);
    });
  }

  private clearSleep(): void {
    if (this.sleepTimer !== null) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    if (this.wakeSleep) {
      const wake = this.wakeSleep;
      this.wakeSleep = null;
      wake();
    }
  }

  /**
   * Computes the backoff delay for a given attempt (1-based) using capped
   * exponential backoff with full jitter, clamped to [0, maxRetryDelayMs].
   */
  private computeBackoffDelay(attempt: number): number {
    const exponential = this.retryDelayMs * 2 ** Math.max(0, attempt - 1);
    const capped = Math.min(exponential, this.maxRetryDelayMs);
    if (!this.jitter) {
      return capped;
    }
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
          this.logger.error("retry_aborted_non_transient", {
            component: "SorobanPoller",
            attempt,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
        if (attempt > this.maxRetries) {
          this.logger.error("retries_exhausted", {
            component: "SorobanPoller",
            attempt,
            maxRetries: this.maxRetries,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
        this.metrics?.recordRetry();
        const delayMs = this.computeBackoffDelay(attempt);
        this.logger.warn("retry_scheduled", {
          component: "SorobanPoller",
          attempt,
          maxRetries: this.maxRetries,
          delayMs,
          error: error instanceof Error ? error.message : String(error),
        });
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
      const cause = record.cause;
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
   * Processes a ledger range. Returns `success=true` if processing
   * completes, otherwise returns an error and stops without advancing
   * the cursor.
   */
  public async processLedgerRange<TEvent = unknown>(
    startLedger: number,
    endLedger: number,
    fetchEvents: (start: number, end: number) => Promise<TEvent[]>,
    processEvent: (event: TEvent) => Promise<void>,
    updateCursor: (ledger: number) => Promise<void>,
  ): Promise<PollResult> {
    if (this.stopped) {
      return { success: false, error: new Error("Poller is stopped") };
    }

    const execute = async (): Promise<PollResult> => {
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
        this.logger.debug("range_completed", {
          component: "SorobanPoller",
          startLedger,
          endLedger,
          eventCount: events.length,
        });
        this.metrics?.recordPollSuccess(endLedger);
        return { success: true, lastProcessedLedger: endLedger };
      } catch (error) {
        // Return the error to surface it. Cursor is intentionally not advanced.
        this.logger.error("range_failed", {
          component: "SorobanPoller",
          startLedger,
          endLedger,
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    };

    const rangePromise = execute().finally(() => {
      if (this.inFlightRange === rangePromise) {
        this.inFlightRange = null;
      }
    });
    this.inFlightRange = rangePromise;
    return rangePromise;
  }
}
