import { EventEmitter } from "node:events";
import { describe, expect, test, vi } from "vitest";
import { createLogger } from "../logger/index.js";
import { SorobanPoller } from "../poller/index.js";
import {
  type AdvisoryLockDataSource,
  AdvisoryLockNotAcquiredError,
  type AdvisoryLockSession,
  DOMAIN_ADVISORY_LOCK_KEYS,
  PostgresAdvisoryLock,
  getAdvisoryLockKey,
} from "./advisory-lock.js";

/**
 * In-memory multi-session Postgres advisory-lock simulator matching
 * `pg_try_advisory_lock($1)` and `pg_advisory_unlock($1)` semantics.
 */
class FakePostgresLockServer {
  private readonly owners = new Map<number, number>();
  private nextSessionId = 1;

  public createDataSource(): AdvisoryLockDataSource & {
    dropSession: (sessionId: number, err?: Error) => void;
    sessions: Map<number, EventEmitter>;
  } {
    const sessions = new Map<number, EventEmitter>();
    const server = this;

    return {
      sessions,
      dropSession(sessionId: number, err?: Error) {
        for (const [key, owner] of server.owners.entries()) {
          if (owner === sessionId) {
            server.owners.delete(key);
          }
        }
        const emitter = sessions.get(sessionId);
        if (emitter) {
          if (err) {
            emitter.emit("error", err);
          } else {
            emitter.emit("end");
          }
        }
      },
      createQueryRunner(): AdvisoryLockSession {
        const sessionId = server.nextSessionId++;
        const emitter = new EventEmitter();
        sessions.set(sessionId, emitter);
        let released = false;

        return {
          get isReleased() {
            return released;
          },
          databaseConnection: emitter,
          async connect() {},
          async query(sql: string, parameters?: unknown[]) {
            if (released) {
              throw new Error("QueryRunner already released");
            }
            const key = Number(parameters?.[0]);
            if (sql.includes("pg_try_advisory_lock")) {
              const currentOwner = server.owners.get(key);
              if (currentOwner === undefined || currentOwner === sessionId) {
                server.owners.set(key, sessionId);
                return [{ acquired: true }];
              }
              return [{ acquired: false }];
            }
            if (sql.includes("pg_advisory_unlock")) {
              const currentOwner = server.owners.get(key);
              if (currentOwner === sessionId) {
                server.owners.delete(key);
                return [{ unlocked: true }];
              }
              return [{ unlocked: false }];
            }
            return [{ "?column?": 1 }];
          },
          async release() {
            released = true;
            for (const [key, owner] of server.owners.entries()) {
              if (owner === sessionId) {
                server.owners.delete(key);
              }
            }
          },
        };
      },
    };
  }
}

describe("PostgresAdvisoryLock", () => {
  const silentLogger = createLogger({ level: "error", write: () => {} });

  test("defines stable, distinct lock keys per domain", () => {
    expect(getAdvisoryLockKey("streams")).toBe(DOMAIN_ADVISORY_LOCK_KEYS.streams);
    expect(getAdvisoryLockKey("distributions")).toBe(DOMAIN_ADVISORY_LOCK_KEYS.distributions);
    expect(DOMAIN_ADVISORY_LOCK_KEYS.streams).not.toBe(DOMAIN_ADVISORY_LOCK_KEYS.distributions);
  });

  test("prevents a second indexer instance from polling while the first holds the lock", async () => {
    const pg = new FakePostgresLockServer();
    const ds = pg.createDataSource();

    const lockA = new PostgresAdvisoryLock(ds, {
      domain: "streams",
      onConflict: "exit",
      logger: silentLogger,
    });
    const lockB = new PostgresAdvisoryLock(ds, {
      domain: "streams",
      onConflict: "exit",
      logger: silentLogger,
    });

    const pollerA = new SorobanPoller();
    const pollerB = new SorobanPoller();
    const fetchA = vi.fn().mockResolvedValue([]);
    const fetchB = vi.fn().mockResolvedValue([]);

    expect(await lockA.acquire()).toBe(true);
    expect(lockA.isHeld()).toBe(true);

    // Instance B cannot acquire while Instance A holds the lock and therefore does not poll.
    await expect(lockB.acquire()).rejects.toBeInstanceOf(AdvisoryLockNotAcquiredError);
    expect(lockB.isHeld()).toBe(false);
    expect(fetchB).not.toHaveBeenCalled();

    // Instance A polls normally while holding the lock.
    const resA = await pollerA.processLedgerRange(10, 20, fetchA, vi.fn(), vi.fn());
    expect(resA.success).toBe(true);
    expect(fetchA).toHaveBeenCalledTimes(1);

    // Once Instance A releases on shutdown, Instance B acquires and can poll.
    await lockA.release();
    expect(lockA.isHeld()).toBe(false);

    expect(await lockB.acquire()).toBe(true);
    const resB = await pollerB.processLedgerRange(21, 30, fetchB, vi.fn(), vi.fn());
    expect(resB.success).toBe(true);
    expect(fetchB).toHaveBeenCalledTimes(1);

    await lockB.release();
  });

  test("wait mode retries until the first holder releases", async () => {
    const pg = new FakePostgresLockServer();
    const ds = pg.createDataSource();

    const lockA = new PostgresAdvisoryLock(ds, {
      domain: "distributions",
      onConflict: "wait",
      retryIntervalMs: 10,
      logger: silentLogger,
    });
    const lockB = new PostgresAdvisoryLock(ds, {
      domain: "distributions",
      onConflict: "wait",
      retryIntervalMs: 10,
      logger: silentLogger,
    });

    await lockA.acquire();
    const acquireBPromise = lockB.acquire();

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(lockB.isHeld()).toBe(false);

    await lockA.release();
    expect(await acquireBPromise).toBe(true);
    expect(lockB.isHeld()).toBe(true);

    await lockB.release();
  });

  test("detects connection loss and stops the poller immediately", async () => {
    const pg = new FakePostgresLockServer();
    const ds = pg.createDataSource();

    const poller = new SorobanPoller();
    const onLockLost = vi.fn(() => {
      void poller.stop();
    });

    const lock = new PostgresAdvisoryLock(ds, {
      domain: "streams",
      onConflict: "exit",
      onLockLost,
      logger: silentLogger,
    });

    await lock.acquire();
    expect(lock.isHeld()).toBe(true);

    // Simulate the Postgres session dropping unexpectedly.
    ds.dropSession(1, new Error("connection terminated unexpectedly"));

    expect(lock.isHeld()).toBe(false);
    expect(onLockLost).toHaveBeenCalledTimes(1);

    // Poller refuses to start any new range after stop() was triggered by lock loss.
    const fetch = vi.fn().mockResolvedValue([]);
    const res = await poller.processLedgerRange(1, 10, fetch, vi.fn(), vi.fn());
    expect(res.success).toBe(false);
    expect(fetch).not.toHaveBeenCalled();

    await lock.release();
  });
});
