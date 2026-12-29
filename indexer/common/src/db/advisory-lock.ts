import type { DataSource, QueryRunner } from "typeorm";
import { type StructuredLogger, logger as defaultLogger } from "../logger/index.js";

/**
 * Stable PostgreSQL advisory lock keys per indexer domain.
 *
 * Each domain owns a unique, permanent positive integer key so multiple
 * domains can run concurrently against the same database while at most one
 * active replica writes for any given domain.
 */
export const DOMAIN_ADVISORY_LOCK_KEYS = {
  streams: 1_001_001,
  distributions: 1_001_002,
} as const;

export type IndexerDomain = keyof typeof DOMAIN_ADVISORY_LOCK_KEYS;

export type AdvisoryLockConflictMode = "wait" | "exit";

/** Minimal query runner contract needed for session-scoped Postgres advisory locks. */
export interface AdvisoryLockSession {
  connect(): Promise<unknown>;
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
  release(): Promise<void>;
  readonly isReleased?: boolean;
  /** Optional underlying pg client exposing `'error'` / `'end'` events for connection-loss detection. */
  readonly databaseConnection?: {
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    off?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  };
}

export interface AdvisoryLockDataSource {
  createQueryRunner(): AdvisoryLockSession;
}

export interface AdvisoryLockOptions {
  /** Indexer domain (maps to a stable lock key in `DOMAIN_ADVISORY_LOCK_KEYS`). */
  domain: IndexerDomain;
  /** Optional explicit lock key override (defaults to `DOMAIN_ADVISORY_LOCK_KEYS[domain]`). */
  lockKey?: number;
  /** Behavior when another replica already holds the lock (`"wait"` or `"exit"`, default `"wait"`). */
  onConflict?: AdvisoryLockConflictMode;
  /** Retry interval in ms when `onConflict === "wait"` (default `5000`). */
  retryIntervalMs?: number;
  /** Optional max retry attempts in `"wait"` mode before throwing (default unlimited). */
  maxRetries?: number;
  /** Optional callback invoked immediately if the holding Postgres connection drops. */
  onLockLost?: (reason: Error) => void;
  /** Optional periodic heartbeat interval in ms to verify session health (`0` disables). */
  heartbeatIntervalMs?: number;
  logger?: StructuredLogger;
}

export class AdvisoryLockNotAcquiredError extends Error {
  constructor(
    public readonly domain: IndexerDomain,
    public readonly lockKey: number,
  ) {
    super(`Advisory lock for domain "${domain}" (key=${lockKey}) is held by another instance`);
    this.name = "AdvisoryLockNotAcquiredError";
  }
}

export function getAdvisoryLockKey(domain: IndexerDomain): number {
  return DOMAIN_ADVISORY_LOCK_KEYS[domain];
}

function parseAdvisoryLockBoolean(rows: unknown, column: string): boolean {
  if (!Array.isArray(rows) || rows.length === 0) {
    return false;
  }
  const first = rows[0] as Record<string, unknown> | undefined;
  if (!first || typeof first !== "object") {
    return false;
  }
  return Boolean(first[column]);
}

/**
 * Guards an indexer domain with a session-level PostgreSQL advisory lock
 * (`pg_try_advisory_lock` / `pg_advisory_unlock`) held on a dedicated QueryRunner.
 *
 * If the dedicated session drops or a heartbeat query fails, the guard marks
 * the lock lost and invokes `onLockLost` so the poller stops immediately.
 */
export class PostgresAdvisoryLock {
  public readonly domain: IndexerDomain;
  public readonly lockKey: number;

  private readonly dataSource: AdvisoryLockDataSource;
  private readonly onConflict: AdvisoryLockConflictMode;
  private readonly retryIntervalMs: number;
  private readonly maxRetries: number | undefined;
  private readonly onLockLost: ((reason: Error) => void) | undefined;
  private readonly heartbeatIntervalMs: number;
  private readonly log: StructuredLogger;

  private session: AdvisoryLockSession | null = null;
  private held = false;
  private releasing = false;
  private aborted = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private errorListener: ((err: unknown) => void) | null = null;
  private endListener: (() => void) | null = null;

  constructor(dataSource: DataSource | AdvisoryLockDataSource, options: AdvisoryLockOptions) {
    this.dataSource = dataSource as AdvisoryLockDataSource;
    this.domain = options.domain;
    this.lockKey = options.lockKey ?? getAdvisoryLockKey(options.domain);
    this.onConflict = options.onConflict ?? "wait";
    this.retryIntervalMs = options.retryIntervalMs ?? 5_000;
    this.maxRetries = options.maxRetries;
    this.onLockLost = options.onLockLost;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 0;
    this.log = options.logger ?? defaultLogger;
  }

  public isHeld(): boolean {
    return this.held && !this.releasing && this.session !== null && !this.session.isReleased;
  }

  /**
   * Attempt to acquire the advisory lock on a dedicated database session.
   *
   * - In `"exit"` mode, throws `AdvisoryLockNotAcquiredError` immediately on contention.
   * - In `"wait"` mode, retries every `retryIntervalMs` until acquired, aborted, or `maxRetries` is reached.
   */
  public async acquire(): Promise<boolean> {
    if (this.held) {
      return true;
    }
    this.aborted = false;

    const session = this.dataSource.createQueryRunner();
    await session.connect();
    this.session = session;
    this.attachConnectionListeners(session);

    let attempts = 0;
    while (!this.aborted) {
      const rows = await session.query("SELECT pg_try_advisory_lock($1) AS acquired", [
        this.lockKey,
      ]);
      const acquired = parseAdvisoryLockBoolean(rows, "acquired");
      if (acquired) {
        this.held = true;
        this.startHeartbeat();
        this.log.info("advisory-lock-acquired", {
          domain: this.domain,
          lockKey: this.lockKey,
        });
        return true;
      }

      attempts++;
      if (this.onConflict === "exit") {
        await this.cleanupSession();
        throw new AdvisoryLockNotAcquiredError(this.domain, this.lockKey);
      }

      if (this.maxRetries !== undefined && attempts >= this.maxRetries) {
        await this.cleanupSession();
        throw new AdvisoryLockNotAcquiredError(this.domain, this.lockKey);
      }

      this.log.warn("advisory-lock-busy", {
        domain: this.domain,
        lockKey: this.lockKey,
        attempt: attempts,
        retryIntervalMs: this.retryIntervalMs,
      });
      await this.delay(this.retryIntervalMs);
    }

    await this.cleanupSession();
    return false;
  }

  /** Cancel any in-progress wait loop and release the advisory lock if held. */
  public async release(): Promise<void> {
    this.aborted = true;
    this.releasing = true;
    this.stopHeartbeat();

    const session = this.session;
    const wasHeld = this.held;
    this.held = false;

    try {
      if (session && wasHeld && !session.isReleased) {
        await session.query("SELECT pg_advisory_unlock($1) AS unlocked", [this.lockKey]);
        this.log.info("advisory-lock-released", {
          domain: this.domain,
          lockKey: this.lockKey,
        });
      }
    } finally {
      await this.cleanupSession();
      this.releasing = false;
    }
  }

  private attachConnectionListeners(session: AdvisoryLockSession): void {
    const conn = session.databaseConnection;
    if (!conn?.on) {
      return;
    }
    this.errorListener = (err: unknown) => {
      const reason = err instanceof Error ? err : new Error(String(err));
      this.handleConnectionLoss(reason);
    };
    this.endListener = () => {
      this.handleConnectionLoss(new Error("PostgreSQL advisory-lock session ended unexpectedly"));
    };
    conn.on("error", this.errorListener);
    conn.on("end", this.endListener);
  }

  private detachConnectionListeners(session: AdvisoryLockSession): void {
    const conn = session.databaseConnection;
    const remove = conn?.off ?? conn?.removeListener;
    if (!conn || !remove) {
      return;
    }
    if (this.errorListener) {
      remove.call(conn, "error", this.errorListener);
      this.errorListener = null;
    }
    if (this.endListener) {
      remove.call(conn, "end", this.endListener);
      this.endListener = null;
    }
  }

  private handleConnectionLoss(reason: Error): void {
    if (!this.held || this.releasing) {
      return;
    }
    this.held = false;
    this.stopHeartbeat();
    this.log.error("advisory-lock-lost", {
      domain: this.domain,
      lockKey: this.lockKey,
      error: reason.message,
    });
    this.onLockLost?.(reason);
  }

  private startHeartbeat(): void {
    if (this.heartbeatIntervalMs <= 0) {
      return;
    }
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.session || !this.held) {
        return;
      }
      void this.session.query("SELECT 1").catch((err: unknown) => {
        const reason = err instanceof Error ? err : new Error(String(err));
        this.handleConnectionLoss(reason);
      });
    }, this.heartbeatIntervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async cleanupSession(): Promise<void> {
    const session = this.session;
    this.session = null;
    if (!session) {
      return;
    }
    this.detachConnectionListeners(session);
    if (!session.isReleased) {
      await session.release();
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export type TypeOrmQueryRunner = QueryRunner;
