export interface IndexerMetricsOptions {
  /** Clock override for deterministic testing (defaults to `Date.now`). */
  now?: () => number;
}

export interface IndexerMetricsSnapshot {
  eventsProcessed: number;
  retries: number;
  latestIndexedLedger: number | null;
  latestChainLedger: number | null;
  ledgerLag: number | null;
  lastPollTimestampMs: number | null;
  lastPollTimestamp: string | null;
  uptimeSeconds: number;
}

/**
 * Tracks runtime counters and ledger progress gauges for an indexer worker.
 */
export class IndexerMetrics {
  private readonly now: () => number;
  private readonly startedAtMs: number;
  private eventsProcessed = 0;
  private retries = 0;
  private latestIndexedLedger: number | null = null;
  private latestChainLedger: number | null = null;
  private lastPollTimestampMs: number | null = null;

  constructor(options: IndexerMetricsOptions = {}) {
    this.now = options.now ?? Date.now;
    this.startedAtMs = this.now();
  }

  public getStartedAtMs(): number {
    return this.startedAtMs;
  }

  public recordEventProcessed(count = 1): void {
    if (!Number.isFinite(count) || count < 0) {
      return;
    }
    this.eventsProcessed += count;
  }

  public recordRetry(count = 1): void {
    if (!Number.isFinite(count) || count < 0) {
      return;
    }
    this.retries += count;
  }

  public recordLedgerIndexed(ledger: number): void {
    if (!Number.isFinite(ledger) || ledger < 0) {
      return;
    }
    const nextLedger = Math.trunc(ledger);
    this.latestIndexedLedger =
      this.latestIndexedLedger === null
        ? nextLedger
        : Math.max(this.latestIndexedLedger, nextLedger);
  }

  public recordPollSuccess(ledger?: number, timestampMs: number = this.now()): void {
    this.lastPollTimestampMs = timestampMs;
    if (ledger !== undefined) {
      this.recordLedgerIndexed(ledger);
    }
  }

  public setLatestChainLedger(ledger: number): void {
    if (!Number.isFinite(ledger) || ledger < 0) {
      return;
    }
    const nextLedger = Math.trunc(ledger);
    this.latestChainLedger =
      this.latestChainLedger === null ? nextLedger : Math.max(this.latestChainLedger, nextLedger);
  }

  public getSnapshot(): IndexerMetricsSnapshot {
    const currentMs = this.now();
    const uptimeSeconds = Math.max(0, (currentMs - this.startedAtMs) / 1000);
    const ledgerLag =
      this.latestChainLedger !== null && this.latestIndexedLedger !== null
        ? Math.max(0, this.latestChainLedger - this.latestIndexedLedger)
        : null;

    return {
      eventsProcessed: this.eventsProcessed,
      retries: this.retries,
      latestIndexedLedger: this.latestIndexedLedger,
      latestChainLedger: this.latestChainLedger,
      ledgerLag,
      lastPollTimestampMs: this.lastPollTimestampMs,
      lastPollTimestamp:
        this.lastPollTimestampMs !== null ? new Date(this.lastPollTimestampMs).toISOString() : null,
      uptimeSeconds,
    };
  }

  public toJSON(): IndexerMetricsSnapshot {
    return this.getSnapshot();
  }

  /**
   * Formats metrics in Prometheus text exposition format (`0.0.4`).
   * Nullable gauges omit their sample line until a value is observed.
   */
  public toPrometheus(): string {
    const snapshot = this.getSnapshot();
    const lines: string[] = [
      "# HELP indexer_events_processed_total Total number of Soroban events processed.",
      "# TYPE indexer_events_processed_total counter",
      `indexer_events_processed_total ${snapshot.eventsProcessed}`,
      "# HELP indexer_retries_total Total number of transient poll retries.",
      "# TYPE indexer_retries_total counter",
      `indexer_retries_total ${snapshot.retries}`,
      "# HELP indexer_latest_indexed_ledger Latest Soroban ledger successfully indexed.",
      "# TYPE indexer_latest_indexed_ledger gauge",
    ];

    if (snapshot.latestIndexedLedger !== null) {
      lines.push(`indexer_latest_indexed_ledger ${snapshot.latestIndexedLedger}`);
    }

    lines.push(
      "# HELP indexer_latest_chain_ledger Latest Soroban ledger observed on RPC.",
      "# TYPE indexer_latest_chain_ledger gauge",
    );
    if (snapshot.latestChainLedger !== null) {
      lines.push(`indexer_latest_chain_ledger ${snapshot.latestChainLedger}`);
    }

    lines.push(
      "# HELP indexer_ledger_lag Number of ledgers the indexer is behind the chain tip.",
      "# TYPE indexer_ledger_lag gauge",
    );
    if (snapshot.ledgerLag !== null) {
      lines.push(`indexer_ledger_lag ${snapshot.ledgerLag}`);
    }

    lines.push(
      "# HELP indexer_last_poll_timestamp_seconds Unix timestamp in seconds of the last successful poll.",
      "# TYPE indexer_last_poll_timestamp_seconds gauge",
    );
    if (snapshot.lastPollTimestampMs !== null) {
      lines.push(`indexer_last_poll_timestamp_seconds ${snapshot.lastPollTimestampMs / 1000}`);
    }

    lines.push(
      "# HELP indexer_uptime_seconds Elapsed uptime of the indexer metrics tracker in seconds.",
      "# TYPE indexer_uptime_seconds gauge",
      `indexer_uptime_seconds ${snapshot.uptimeSeconds}`,
      "",
    );

    return lines.join("\n");
  }
}
