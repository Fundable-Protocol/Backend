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
  effectiveStartLedger?: number;
  clampedFromLedger?: number;
  skippedLedgers?: number;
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
    if (error instanceof LedgerRetentionError) {
      return false;
    }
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
      this.metrics?.recordPollSuccess(endLedger);
      return { success: true, lastProcessedLedger: endLedger };
    } catch (error) {
      // Retention violations require operator intervention; fail fast instead of
      // surfacing a retriable poll failure that a loop would spin on.
      if (error instanceof LedgerRetentionError) {
        throw error;
      }
      // Return the error to surface it. Cursor is intentionally not advanced.
      return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }
}
