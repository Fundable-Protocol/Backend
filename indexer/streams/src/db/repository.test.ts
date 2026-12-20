import { IndexedEvent } from "@fundable-indexer/common";
import type { DataSource, EntityManager } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";
import { type EventIdentity, StreamRepository, type StreamUnitOfWork } from "./repository.js";

interface IndexedEventRow {
  contractId: string;
  ledgerNumber: number;
  txHash: string;
  eventIndex: number;
}

interface StreamRow {
  id: string;
  sender: string;
  recipient: string;
  token: string;
  totalAmount: string;
  startTime: string;
  endTime: string;
  amountWithdrawn: string;
  canceled: boolean;
}

interface WithdrawalActionRow {
  streamId: string;
  recipient: string;
  amount: string;
  txHash: string;
  timestamp: string;
}

interface CancelActionRow {
  streamId: string;
  canceler: string;
  txHash: string;
  timestamp: string;
}

interface DbSnapshot {
  indexedEvents: Map<string, IndexedEventRow>;
  streams: Map<string, StreamRow>;
  withdrawals: WithdrawalActionRow[];
  cancels: CancelActionRow[];
}

interface ExecutedQuery {
  kind: "insert" | "update";
  entity: unknown;
}

function eventKey(row: IndexedEventRow): string {
  return `${row.contractId}|${row.ledgerNumber}|${row.txHash}|${row.eventIndex}`;
}

function cloneSnapshot(src: DbSnapshot): DbSnapshot {
  return {
    indexedEvents: new Map(Array.from(src.indexedEvents.entries(), ([k, v]) => [k, { ...v }])),
    streams: new Map(Array.from(src.streams.entries(), ([k, v]) => [k, { ...v }])),
    withdrawals: src.withdrawals.map((row) => ({ ...row })),
    cancels: src.cancels.map((row) => ({ ...row })),
  };
}

function makePgUniqueViolation(constraint = "uq_indexed_event_identity"): Error {
  return Object.assign(
    new Error(`duplicate key value violates unique constraint "${constraint}"`),
    {
      driverError: {
        code: "23505",
        constraint,
      },
    },
  );
}

function createTransactionalInMemoryDb(options?: {
  onBeforeExecute?: (op: ExecutedQuery) => void;
  onAfterExecute?: (op: ExecutedQuery) => void;
  onBeforeCommit?: () => void;
}) {
  let committed: DbSnapshot = {
    indexedEvents: new Map(),
    streams: new Map(),
    withdrawals: [],
    cancels: [],
  };
  let transactionStarts = 0;
  let transactionCommits = 0;
  let transactionRollbacks = 0;

  function createManager(target: DbSnapshot): EntityManager {
    const createQueryBuilder = () => {
      let kind: "insert" | "update" | null = null;
      let entity: unknown = null;
      let values: Record<string, unknown> = {};
      let updates: Record<string, unknown> = {};
      let ignoreConflict = false;
      const params: Record<string, unknown> = {};

      const qb = {
        insert() {
          kind = "insert";
          return qb;
        },
        into(targetEntity: unknown) {
          entity = targetEntity;
          return qb;
        },
        values(v: Record<string, unknown>) {
          values = v;
          return qb;
        },
        orIgnore() {
          ignoreConflict = true;
          return qb;
        },
        update(targetEntity: unknown) {
          kind = "update";
          entity = targetEntity;
          return qb;
        },
        set(u: Record<string, unknown>) {
          updates = u;
          return qb;
        },
        where(_clause: string, whereParams?: Record<string, unknown>) {
          if (whereParams) {
            Object.assign(params, whereParams);
          }
          return qb;
        },
        setParameter(key: string, value: unknown) {
          params[key] = value;
          return qb;
        },
        async execute() {
          if (!kind) {
            throw new Error("Query kind was not set");
          }

          const op: ExecutedQuery = { kind, entity };
          options?.onBeforeExecute?.(op);

          if (kind === "insert") {
            if (entity === IndexedEvent) {
              const row: IndexedEventRow = {
                contractId: String(values.contractId),
                ledgerNumber: Number(values.ledgerNumber),
                txHash: String(values.txHash),
                eventIndex: Number(values.eventIndex),
              };
              const key = eventKey(row);
              if (target.indexedEvents.has(key)) {
                if (!ignoreConflict) {
                  throw makePgUniqueViolation();
                }
              } else {
                target.indexedEvents.set(key, row);
              }
            } else if (entity === Stream) {
              const row: StreamRow = {
                id: String(values.id),
                sender: String(values.sender),
                recipient: String(values.recipient),
                token: String(values.token),
                totalAmount: String(values.totalAmount),
                startTime: String(values.startTime),
                endTime: String(values.endTime),
                amountWithdrawn: String(values.amountWithdrawn ?? "0"),
                canceled: Boolean(values.canceled ?? false),
              };
              if (target.streams.has(row.id)) {
                if (!ignoreConflict) {
                  throw makePgUniqueViolation("PK_stream");
                }
              } else {
                target.streams.set(row.id, row);
              }
            } else if (entity === WithdrawalAction) {
              target.withdrawals.push({
                streamId: String(values.streamId),
                recipient: String(values.recipient),
                amount: String(values.amount),
                txHash: String(values.txHash),
                timestamp: String(values.timestamp),
              });
            } else if (entity === CancelAction) {
              target.cancels.push({
                streamId: String(values.streamId),
                canceler: String(values.canceler),
                txHash: String(values.txHash),
                timestamp: String(values.timestamp),
              });
            }
          } else if (kind === "update" && entity === Stream) {
            const streamId = String(params.id);
            const stream = target.streams.get(streamId);
            if (stream) {
              if (typeof updates.totalAmount === "function") {
                stream.totalAmount = (
                  BigInt(stream.totalAmount) + BigInt(String(params.fundAmount))
                ).toString();
              }
              if (typeof updates.amountWithdrawn === "function") {
                stream.amountWithdrawn = (
                  BigInt(stream.amountWithdrawn) + BigInt(String(params.withdrawalAmount))
                ).toString();
              }
              if (typeof updates.canceled === "boolean") {
                stream.canceled = updates.canceled;
              }
            }
          }

          options?.onAfterExecute?.(op);
          return { identifiers: [], generatedMaps: [], raw: [] };
        },
      };

      return qb;
    };

    return { createQueryBuilder } as unknown as EntityManager;
  }

  const dataSource = {
    get manager(): EntityManager {
      return createManager(committed);
    },
    async transaction<T>(cb: (manager: EntityManager) => Promise<T>): Promise<T> {
      transactionStarts += 1;
      const staged = cloneSnapshot(committed);
      const txManager = createManager(staged);
      try {
        const result = await cb(txManager);
        options?.onBeforeCommit?.();
        committed = staged;
        transactionCommits += 1;
        return result;
      } catch (err) {
        transactionRollbacks += 1;
        throw err;
      }
    },
  } as unknown as DataSource;

  return {
    dataSource,
    getState: () => committed,
    getStats: () => ({
      transactionStarts,
      transactionCommits,
      transactionRollbacks,
    }),
  };
}

const sampleIdentity: EventIdentity = {
  contractId: "CSTREAM123",
  ledgerNumber: 200,
  txHash: "tx-create-1",
  eventIndex: 2,
};

describe("StreamRepository", () => {
  it("commits event identity and stream creation atomically in one transaction", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    const result = await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    expect(result).toEqual({ alreadyProcessed: false });
    expect(db.getStats()).toEqual({
      transactionStarts: 1,
      transactionCommits: 1,
      transactionRollbacks: 0,
    });
    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().streams.get("stream-1")).toMatchObject({
      id: "stream-1",
      sender: "GSENDER",
      recipient: "GRECIPIENT",
      token: "USDC",
      totalAmount: "1000",
      amountWithdrawn: "0",
      canceled: false,
    });
  });

  it("rolls back both identity and domain writes on a simulated failure after createStream", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    await expect(
      repo.withEventTransaction(sampleIdentity, async (tx) => {
        await tx.createStream({
          id: "stream-1",
          sender: "GSENDER",
          recipient: "GRECIPIENT",
          token: "USDC",
          totalAmount: "1000",
          startTime: "10000",
          endTime: "20000",
        });
        throw new Error("simulated crash after domain write");
      }),
    ).rejects.toThrow("simulated crash after domain write");

    expect(db.getStats()).toEqual({
      transactionStarts: 1,
      transactionCommits: 0,
      transactionRollbacks: 1,
    });
    expect(db.getState().indexedEvents.size).toBe(0);
    expect(db.getState().streams.size).toBe(0);

    // Retrying the same event after rollback succeeds cleanly because no identity row leaked.
    const retryResult = await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    expect(retryResult).toEqual({ alreadyProcessed: false });
    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().streams.size).toBe(1);
  });

  it("rolls back both identity and domain writes on a simulated failure after fundStream", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    const fundIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 201,
      txHash: "tx-fund-1",
      eventIndex: 0,
    };

    await expect(
      repo.withEventTransaction(fundIdentity, async (tx) => {
        await tx.fundStream({ streamId: "stream-1", amount: "5000" });
        throw new Error("simulated failure after fund write");
      }),
    ).rejects.toThrow("simulated failure after fund write");

    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().streams.get("stream-1")?.totalAmount).toBe("1000");
  });

  it("rolls back identity, withdrawal action, and stream update when failure occurs mid-withdrawal or after", async () => {
    let failOnStreamUpdate = true;
    const db = createTransactionalInMemoryDb({
      onBeforeExecute(op) {
        if (failOnStreamUpdate && op.kind === "update" && op.entity === Stream) {
          throw new Error("simulated failure updating stream after withdrawal insert");
        }
      },
    });
    const repo = new StreamRepository(db.dataSource);

    await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    const withdrawalIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 202,
      txHash: "tx-withdraw-1",
      eventIndex: 1,
    };

    await expect(
      repo.withEventTransaction(withdrawalIdentity, async (tx) => {
        await tx.recordWithdrawal({
          streamId: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          txHash: "tx-withdraw-1",
          timestamp: "1717200000",
        });
      }),
    ).rejects.toThrow("simulated failure updating stream after withdrawal insert");

    // Withdrawal action, stream amountWithdrawn, and indexed_event must all be rolled back.
    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().withdrawals).toHaveLength(0);
    expect(db.getState().streams.get("stream-1")?.amountWithdrawn).toBe("0");

    // Simulate failure after the full recordWithdrawal domain write completes.
    failOnStreamUpdate = false;
    await expect(
      repo.withEventTransaction(withdrawalIdentity, async (tx) => {
        await tx.recordWithdrawal({
          streamId: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          txHash: "tx-withdraw-1",
          timestamp: "1717200000",
        });
        throw new Error("simulated failure after withdrawal write");
      }),
    ).rejects.toThrow("simulated failure after withdrawal write");

    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().withdrawals).toHaveLength(0);
    expect(db.getState().streams.get("stream-1")?.amountWithdrawn).toBe("0");
  });

  it("rolls back identity, cancel action, and stream flag on a simulated failure after recordCancel", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    const cancelIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 203,
      txHash: "tx-cancel-1",
      eventIndex: 0,
    };

    await expect(
      repo.withEventTransaction(cancelIdentity, async (tx) => {
        await tx.recordCancel({
          streamId: "stream-1",
          canceler: "GSENDER",
          txHash: "tx-cancel-1",
          timestamp: "1717200100",
        });
        throw new Error("simulated failure after cancel write");
      }),
    ).rejects.toThrow("simulated failure after cancel write");

    expect(db.getState().indexedEvents.size).toBe(1);
    expect(db.getState().cancels).toHaveLength(0);
    expect(db.getState().streams.get("stream-1")?.canceled).toBe(false);
  });

  it("treats a unique violation on the identity row as already processed without double-counting", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    await repo.withEventTransaction(sampleIdentity, async (tx) => {
      await tx.createStream({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    const fundIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 201,
      txHash: "tx-fund-1",
      eventIndex: 1,
    };
    const fundWork = vi.fn(async (tx: StreamUnitOfWork) => {
      await tx.fundStream({ streamId: "stream-1", amount: "5000" });
    });

    const first = await repo.withEventTransaction(fundIdentity, fundWork);
    const second = await repo.withEventTransaction(fundIdentity, fundWork);

    expect(first).toEqual({ alreadyProcessed: false });
    expect(second).toEqual({ alreadyProcessed: true });
    expect(fundWork).toHaveBeenCalledTimes(1);
    expect(db.getState().streams.get("stream-1")?.totalAmount).toBe("6000");
    expect(db.getState().indexedEvents.size).toBe(2);

    const withdrawalIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 202,
      txHash: "tx-withdraw-1",
      eventIndex: 1,
    };
    const withdrawWork = vi.fn(async (tx: StreamUnitOfWork) => {
      await tx.recordWithdrawal({
        streamId: "stream-1",
        recipient: "GRECIPIENT",
        amount: "250",
        txHash: "tx-withdraw-1",
        timestamp: "1717200000",
      });
    });

    expect(await repo.withEventTransaction(withdrawalIdentity, withdrawWork)).toEqual({
      alreadyProcessed: false,
    });
    expect(await repo.withEventTransaction(withdrawalIdentity, withdrawWork)).toEqual({
      alreadyProcessed: true,
    });
    expect(withdrawWork).toHaveBeenCalledTimes(1);
    expect(db.getState().withdrawals).toHaveLength(1);
    expect(db.getState().streams.get("stream-1")?.amountWithdrawn).toBe("250");

    const cancelIdentity: EventIdentity = {
      contractId: "CSTREAM123",
      ledgerNumber: 203,
      txHash: "tx-cancel-1",
      eventIndex: 1,
    };
    const cancelWork = vi.fn(async (tx: StreamUnitOfWork) => {
      await tx.recordCancel({
        streamId: "stream-1",
        canceler: "GSENDER",
        txHash: "tx-cancel-1",
        timestamp: "1717200100",
      });
    });

    expect(await repo.withEventTransaction(cancelIdentity, cancelWork)).toEqual({
      alreadyProcessed: false,
    });
    expect(await repo.withEventTransaction(cancelIdentity, cancelWork)).toEqual({
      alreadyProcessed: true,
    });
    expect(cancelWork).toHaveBeenCalledTimes(1);
    expect(db.getState().cancels).toHaveLength(1);
    expect(db.getState().streams.get("stream-1")?.canceled).toBe(true);
  });

  it("handles unique violations surfaced via top-level code or error message", async () => {
    const topLevelCodeDb = createTransactionalInMemoryDb({
      onBeforeExecute(op) {
        if (op.kind === "insert" && op.entity === IndexedEvent) {
          throw Object.assign(new Error("duplicate key"), { code: "23505" });
        }
      },
    });
    const repo1 = new StreamRepository(topLevelCodeDb.dataSource);
    const work1 = vi.fn();
    expect(await repo1.withEventTransaction(sampleIdentity, work1)).toEqual({
      alreadyProcessed: true,
    });
    expect(work1).not.toHaveBeenCalled();

    const genericMessageDb = createTransactionalInMemoryDb({
      onBeforeExecute(op) {
        if (op.kind === "insert" && op.entity === IndexedEvent) {
          throw new Error("UNIQUE constraint failed: indexed_event.contractId");
        }
      },
    });
    const repo2 = new StreamRepository(genericMessageDb.dataSource);
    const work2 = vi.fn();
    expect(await repo2.withEventTransaction(sampleIdentity, work2)).toEqual({
      alreadyProcessed: true,
    });
    expect(work2).not.toHaveBeenCalled();
  });

  it("re-throws non-identity unique violations and other database errors", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    // Unique violation raised inside the domain callback must NOT be mistaken for a duplicate event.
    await expect(
      repo.withEventTransaction(sampleIdentity, async () => {
        throw makePgUniqueViolation("PK_some_other_table");
      }),
    ).rejects.toThrow("PK_some_other_table");
    expect(db.getState().indexedEvents.size).toBe(0);

    // Non-unique DB error on the identity insert must be re-thrown.
    const failingIdentityDb = createTransactionalInMemoryDb({
      onBeforeExecute(op) {
        if (op.kind === "insert" && op.entity === IndexedEvent) {
          throw Object.assign(new Error("deadlock detected"), {
            driverError: { code: "40P01" },
          });
        }
      },
    });
    const failingRepo = new StreamRepository(failingIdentityDb.dataSource);
    await expect(failingRepo.withEventTransaction(sampleIdentity, vi.fn())).rejects.toThrow(
      "deadlock detected",
    );

    // Unique violation on an unrelated constraint during identity insert must be re-thrown.
    const unrelatedConstraintDb = createTransactionalInMemoryDb({
      onBeforeExecute(op) {
        if (op.kind === "insert" && op.entity === IndexedEvent) {
          throw makePgUniqueViolation("PK_indexed_event_id");
        }
      },
    });
    const unrelatedRepo = new StreamRepository(unrelatedConstraintDb.dataSource);
    await expect(unrelatedRepo.withEventTransaction(sampleIdentity, vi.fn())).rejects.toThrow(
      "PK_indexed_event_id",
    );
  });

  it("supports standalone persistence methods directly", async () => {
    const db = createTransactionalInMemoryDb();
    const repo = new StreamRepository(db.dataSource);

    await repo.createStream({
      id: "stream-standalone",
      sender: "GSENDER",
      recipient: "GRECIPIENT",
      token: "USDC",
      totalAmount: "100",
      startTime: "1000",
      endTime: "2000",
    });
    await repo.fundStream({ streamId: "stream-standalone", amount: "50" });
    await repo.recordWithdrawal({
      streamId: "stream-standalone",
      recipient: "GRECIPIENT",
      amount: "25",
      txHash: "tx-w",
      timestamp: "1500",
    });
    await repo.recordCancel({
      streamId: "stream-standalone",
      canceler: "GSENDER",
      txHash: "tx-c",
      timestamp: "1600",
    });

    expect(db.getState().streams.get("stream-standalone")).toMatchObject({
      totalAmount: "150",
      amountWithdrawn: "25",
      canceled: true,
    });
    expect(db.getState().withdrawals).toHaveLength(1);
    expect(db.getState().cancels).toHaveLength(1);
  });
});
