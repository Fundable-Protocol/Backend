import { type StructuredLogger, logger as defaultLogger } from "../logger/index.js";
import type { IndexerMetrics } from "../server/metrics.js";

export interface PollerOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  maxRetryDelayMs?: number;
  jitter?: boolean;
  metrics?: IndexerMetrics;
  logger?: StructuredLogger;
}

export interface PollResult {
  success: boolean;
  error?: Error;
  lastProcessedLedger?: number;
  effectiveStartLedger?: number;
  clampedFromLedger?: number;
  skippedLedgers?: number;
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
    const jittered = this.jitter ? Math.random() * capped : capped;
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
   * Compares `startLedger` against `oldestLedger` returned by Soroban RPC `getHealth`.
   *
   * - When `startLedger >= oldestLedger`, returns the unchanged start ledger.
   * - When `startLedger < oldestLedger` and `allowLedgerGap` is `false` (default),
   *   throws {@link LedgerRetentionError} so ledgers are never skipped silently.
   * - When `startLedger < oldestLedger` and `allowLedgerGap` is `true`, logs a loud
   *   warning and clamps the start ledger forward to `oldestLedger`.
   */
  public async validateStartLedger(
    startLedger: number,
    rpcClient?: SorobanHealthClient,
  ): Promise<LedgerRetentionCheckResult> {
    const client = rpcClient ?? this.rpcClient ?? sorobanClient;
    const health = await this.withRetry(() => getRpcHealth(client));

    if (startLedger >= health.oldestLedger) {
      return {
        startLedger,
        requestedStartLedger: startLedger,
        oldestLedger: health.oldestLedger,
        ...(health.latestLedger !== undefined ? { latestLedger: health.latestLedger } : {}),
        clamped: false,
        skippedLedgers: 0,
      };
    }

    if (!this.allowLedgerGap) {
      throw new LedgerRetentionError({
        requestedLedger: startLedger,
        oldestLedger: health.oldestLedger,
        ...(health.latestLedger !== undefined ? { latestLedger: health.latestLedger } : {}),
      });
    }

    const skippedLedgers = health.oldestLedger - startLedger;
    const lastSkippedLedger = health.oldestLedger - 1;
    this.logger.warn(
      [
        `[WARNING] ALLOW_LEDGER_GAP=true: Start ledger ${startLedger} is older than Soroban RPC oldestLedger ${health.oldestLedger}.`,
        `Clamping start ledger to ${health.oldestLedger} and skipping ${skippedLedgers} ledger${skippedLedgers === 1 ? "" : "s"} (${startLedger}..${lastSkippedLedger}).`,
        "Events in skipped ledgers will NOT be indexed; backfill from an archive source if complete history is required (see indexer/README.md).",
      ].join(" "),
    );

    return {
      startLedger: health.oldestLedger,
      requestedStartLedger: startLedger,
      oldestLedger: health.oldestLedger,
      ...(health.latestLedger !== undefined ? { latestLedger: health.latestLedger } : {}),
      clamped: true,
      skippedLedgers,
    };
  }

  /**
   * Startup retention check. Resolves the initial start ledger from the persisted
   * cursor (`storedCursor + 1`, when present) or `START_LEDGER` (`startLedger`),
   * and validates it against Soroban RPC `getHealth().oldestLedger`.
   *
   * When neither `storedCursor` nor `startLedger` is provided, resolves to the
   * RPC's current tip (`latestLedger ?? oldestLedger`).
   */
  public async validateStartupLedger(
    options: StartupLedgerOptions = {},
  ): Promise<LedgerRetentionCheckResult> {
    if (options.storedCursor !== undefined) {
      return this.validateStartLedger(options.storedCursor + 1, options.rpcClient);
    }
    if (options.startLedger !== undefined) {
      return this.validateStartLedger(options.startLedger, options.rpcClient);
    }

    const client = options.rpcClient ?? this.rpcClient ?? sorobanClient;
    const health = await this.withRetry(() => getRpcHealth(client));
    const resolvedLedger = health.latestLedger ?? health.oldestLedger;
    return {
      startLedger: resolvedLedger,
      requestedStartLedger: resolvedLedger,
      oldestLedger: health.oldestLedger,
      ...(health.latestLedger !== undefined ? { latestLedger: health.latestLedger } : {}),
      clamped: false,
      skippedLedgers: 0,
    };
  }

  /**
   * Processes a ledger range. Before polling, compares `startLedger` against the
   * RPC's `oldestLedger` (when `rpcClient` is configured) so out-of-window cursors
   * fail fast with {@link LedgerRetentionError} instead of looping on `getEvents` errors
   * (or clamp with a loud warning when `allowLedgerGap` is enabled).
   *
   * Returns `success=true` if processing completes, otherwise returns an error and
   * stops without advancing the cursor.
   */
  public async processLedgerRange<TEvent = unknown>(
    startLedger: number,
    endLedger: number,
    fetchEvents: (start: number, end: number) => Promise<TEvent[]>,
    processEvent: (event: TEvent) => Promise<void>,
    updateCursor: (ledger: number) => Promise<void>,
  ): Promise<PollResult> {
    try {
      let effectiveStartLedger = startLedger;
      let effectiveEndLedger = endLedger;
      let clampedFromLedger: number | undefined;
      let skippedLedgers = 0;

      // 0. Validate startLedger against RPC oldestLedger before polling
      if (this.rpcClient !== undefined) {
        const retentionCheck = await this.validateStartLedger(startLedger);
        effectiveStartLedger = retentionCheck.startLedger;
        if (retentionCheck.clamped) {
          clampedFromLedger = retentionCheck.requestedStartLedger;
          skippedLedgers = retentionCheck.skippedLedgers;
          effectiveEndLedger = Math.max(endLedger, effectiveStartLedger);
        }
      }

      // 1. Fetch events with retry logic for RPC
      const events = await this.withRetry(() =>
        fetchEvents(effectiveStartLedger, effectiveEndLedger),
      );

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
        }),
      );
      this.metrics?.recordPollSuccess(endLedger);
      return { success: true, lastProcessedLedger: endLedger };
    } catch (error) {
      // Retention violations require operator intervention; fail fast instead of
      // surfacing a retriable poll failure that a loop would spin on.
      if (error instanceof LedgerRetentionError) {
        throw error;
      }
      // Return the error to surface it. Cursor is intentionally not advanced.
      console.error(
        JSON.stringify({
          level: "error",
          component: "SorobanPoller",
          startLedger,
          endLedger,
          error: error instanceof Error ? error.message : String(error),
        });
        return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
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
