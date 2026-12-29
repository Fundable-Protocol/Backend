import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { IndexedEvent, type SorobanEventInput, createLogger } from "@fundable-indexer/common";
import type { DataSource, EntityManager } from "typeorm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { CancelAction } from "../db/entity/CancelAction.js";
import { Stream } from "../db/entity/Stream.js";
import { WithdrawalAction } from "../db/entity/WithdrawalAction.js";
import { StreamRepository } from "../db/repository.js";

import { CancelAction } from "../db/entity/CancelAction.js";
import { Stream } from "../db/entity/Stream.js";
import { WithdrawalAction } from "../db/entity/WithdrawalAction.js";
import {
  type EventIdentity,
  type StreamPersistence,
  StreamRepository,
  type StreamUnitOfWork,
} from "../db/repository.js";
import type { StreamHandlerDeps } from "./persistence.js";
import { createStreamCancelHandler } from "./stream-cancel.handler.js";
import { createStreamCreatedHandler } from "./stream-created.handler.js";
import { createStreamFundedHandler } from "./stream-funded.handler.js";
import { createStreamWithdrawalHandler } from "./stream-withdrawal.handler.js";
const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../test/fixtures");

function loadStreamFixture(filename: string): SorobanEventInput {
  const raw = JSON.parse(readFileSync(resolve(fixturesDir, filename), "utf8")) as {
    event: SorobanEventInput;
  };
  return raw.event;
}

const baseEvent: SorobanEventInput = {
  contractId: "CSTREAM123",
  ledger: 200,
  ledgerClosedAt: "2024-06-01T00:00:00Z",
  topic: ["stream_funded"],
  data: {},
  id: "200-2",
  pagingToken: "paging-2",
  id: "0000000523986165760-0000000002",
  pagingToken: "0000000523986165760-0000000002",
};

interface TransactionalFixtureState {
  indexedEvents: Map<
    string,
    { contractId: string; ledgerNumber: number; txHash: string; eventIndex: number }
  >;
  streams: Map<
    string,
    {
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
  >;
  withdrawals: Array<{
    streamId: string;
    recipient: string;
    amount: string;
    txHash: string;
    timestamp: string;
  }>;
  cancels: Array<{
    streamId: string;
    canceler: string;
    txHash: string;
    timestamp: string;
  }>;
}

function createTransactionalFixture() {
  let committed: TransactionalFixtureState = {
    indexedEvents: new Map(),
    streams: new Map(),
    withdrawals: [],
    cancels: [],
  };
  let failAfterDomainWrite: Error | null = null;

  const clone = (src: TransactionalFixtureState): TransactionalFixtureState => ({
    indexedEvents: new Map(Array.from(src.indexedEvents.entries(), ([k, v]) => [k, { ...v }])),
    streams: new Map(Array.from(src.streams.entries(), ([k, v]) => [k, { ...v }])),
    withdrawals: src.withdrawals.map((r) => ({ ...r })),
    cancels: src.cancels.map((r) => ({ ...r })),
  });

  const createManager = (target: TransactionalFixtureState): EntityManager => {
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
          if (kind === "insert") {
            if (entity === IndexedEvent) {
              const row = {
                contractId: String(values.contractId),
                ledgerNumber: Number(values.ledgerNumber),
                txHash: String(values.txHash),
                eventIndex: Number(values.eventIndex),
              };
              const key = `${row.contractId}|${row.ledgerNumber}|${row.txHash}|${row.eventIndex}`;
              if (target.indexedEvents.has(key)) {
                if (!ignoreConflict) {
                  throw Object.assign(
                    new Error(
                      'duplicate key value violates unique constraint "uq_indexed_event_identity"',
                    ),
                    {
                      driverError: {
                        code: "23505",
                        constraint: "uq_indexed_event_identity",
                      },
                    },
                  );
                }
              } else {
                target.indexedEvents.set(key, row);
              }
            } else if (entity === Stream) {
              const id = String(values.id);
              if (!target.streams.has(id)) {
                target.streams.set(id, {
                  id,
                  sender: String(values.sender),
                  recipient: String(values.recipient),
                  token: String(values.token),
                  totalAmount: String(values.totalAmount),
                  startTime: String(values.startTime),
                  endTime: String(values.endTime),
                  amountWithdrawn: String(values.amountWithdrawn ?? "0"),
                  canceled: Boolean(values.canceled ?? false),
                });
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
            const stream = target.streams.get(String(params.id));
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

          return { identifiers: [], generatedMaps: [], raw: [] };
        },
      };

      return qb;
    };

    return { createQueryBuilder } as unknown as EntityManager;
  };

  const dataSource = {
    get manager(): EntityManager {
      return createManager(committed);
    },
    async transaction<T>(cb: (manager: EntityManager) => Promise<T>): Promise<T> {
      const staged = clone(committed);
      const result = await cb(createManager(staged));
      if (failAfterDomainWrite) {
        const err = failAfterDomainWrite;
        failAfterDomainWrite = null;
        throw err;
      }
      committed = staged;
      return result;
    },
  } as unknown as DataSource;

  const repository = new StreamRepository(dataSource);

  return {
    deps: { streams: repository } satisfies StreamHandlerDeps,
    getState: () => committed,
    failNextTransactionAfterDomainWrite(err: Error) {
      failAfterDomainWrite = err;
    },
  };
}

describe("Stream Handlers", () => {
  let mockTx: {
    createStream: ReturnType<typeof vi.fn>;
    fundStream: ReturnType<typeof vi.fn>;
    recordWithdrawal: ReturnType<typeof vi.fn>;
    recordCancel: ReturnType<typeof vi.fn>;
  };
  let mockWithEventTransaction: ReturnType<typeof vi.fn>;
  let deps: StreamHandlerDeps;

  beforeEach(() => {
    mockTx = {
      createStream: vi.fn(),
      fundStream: vi.fn(),
      recordWithdrawal: vi.fn(),
      recordCancel: vi.fn(),
    };
    mockWithEventTransaction = vi.fn(async (_identity, work) => {
      await work(mockTx);
      return { alreadyProcessed: false };
    });
    } as unknown as import("vitest").Mocked<StreamPersistence>;
      // biome-ignore lint/suspicious/noExplicitAny: partial mock
    } as any;

    mockEvents = {
      isEventProcessed: vi.fn().mockResolvedValue(false),
      recordEventProcessed: vi.fn().mockResolvedValue(true),
    } as unknown as import("vitest").Mocked<EventIdentityStore>;
      // biome-ignore lint/suspicious/noExplicitAny: partial mock
    } as any;

    deps = {
      streams: { ...mockTx, withEventTransaction: mockWithEventTransaction },
    };
  });

  describe("streamCreatedHandler", () => {
    test("persists stream and event identity inside one transaction for valid payload", async () => {
      const handler = createStreamCreatedHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        topic: ["stream_created"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          recipient: "GRECIPIENT",
          amount: "1000",
          start_time: "10000",
          end_time: "20000",
          tx_hash: "tx123",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockWithEventTransaction).toHaveBeenCalledTimes(1);
      expect(mockWithEventTransaction.mock.calls[0]?.[0]).toEqual({
        contractId: "CSTREAM123",
        ledgerNumber: 200,
        txHash: "tx123",
        eventIndex: 2,
      });
      expect(mockTx.createStream).toHaveBeenCalledWith({
        id: "stream-1",
        sender: "GSENDER",
        recipient: "GRECIPIENT",
        token: "",
        totalAmount: "1000",
        startTime: "10000",
        endTime: "20000",
      });
    });

    test("returns ok and skips domain write when identity is already processed", async () => {
      mockWithEventTransaction.mockResolvedValueOnce({ alreadyProcessed: true });
      const handler = createStreamCreatedHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          recipient: "GRECIPIENT",
          amount: "1000",
          start_time: "10000",
          end_time: "20000",
          tx_hash: "tx123",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockTx.createStream).not.toHaveBeenCalled();
    });

    test("returns non-retriable error without opening a transaction when payload is invalid", async () => {
      const handler = createStreamCreatedHandler(deps);
      const result = await handler({ ...baseEvent, data: { sender: "GSENDER" } });
      expect(result).toMatchObject({ ok: false, retriable: false });
      expect(mockWithEventTransaction).not.toHaveBeenCalled();
    });
  });

  describe("streamFundedHandler", () => {
    test("persists funding and event identity inside one transaction for valid payload", async () => {
      const handler = createStreamFundedHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        topic: ["stream_funded"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          amount: "5000",
          token: "USDC",
          tx_hash: "abc123",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockWithEventTransaction).toHaveBeenCalledTimes(1);
      expect(mockWithEventTransaction.mock.calls[0]?.[0]).toEqual({
        contractId: "CSTREAM123",
        ledgerNumber: 200,
        txHash: "abc123",
        eventIndex: 2,
      });
      expect(mockTx.fundStream).toHaveBeenCalledWith({
        streamId: "stream-1",
        amount: "5000",
      });
    });

    test("returns ok and skips domain write when identity is already processed", async () => {
      mockWithEventTransaction.mockResolvedValueOnce({ alreadyProcessed: true });
      const handler = createStreamFundedHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          amount: "5000",
          token: "USDC",
          tx_hash: "abc123",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockTx.fundStream).not.toHaveBeenCalled();
    });
  });

  describe("streamWithdrawalHandler", () => {
    test("persists withdrawal and event identity inside one transaction for valid payload", async () => {
      const handler = createStreamWithdrawalHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        topic: ["stream_withdrawal"],
        data: {
          stream_id: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          tx_hash: "def456",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockWithEventTransaction).toHaveBeenCalledTimes(1);
      expect(mockWithEventTransaction.mock.calls[0]?.[0]).toEqual({
        contractId: "CSTREAM123",
        ledgerNumber: 200,
        txHash: "def456",
        eventIndex: 2,
      });
      expect(mockTx.recordWithdrawal).toHaveBeenCalledWith({
        streamId: "stream-1",
        recipient: "GRECIPIENT",
        amount: "250",
        txHash: "def456",
        timestamp: "1717200000",
      });
    });

    test("returns ok and skips domain write when identity is already processed", async () => {
      mockWithEventTransaction.mockResolvedValueOnce({ alreadyProcessed: true });
      const handler = createStreamWithdrawalHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        data: {
          stream_id: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          tx_hash: "def456",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockTx.recordWithdrawal).not.toHaveBeenCalled();
    });
  });

  describe("streamCancelHandler", () => {
    test("persists cancel and event identity inside one transaction for valid payload", async () => {
      const handler = createStreamCancelHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        topic: ["stream_cancel"],
        data: {
          stream_id: "stream-1",
          cancelled_by: "GSENDER",
          sender_balance: "4750",
          recipient_balance: "250",
          tx_hash: "ghi789",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockWithEventTransaction).toHaveBeenCalledTimes(1);
      expect(mockWithEventTransaction.mock.calls[0]?.[0]).toEqual({
        contractId: "CSTREAM123",
        ledgerNumber: 200,
        txHash: "ghi789",
        eventIndex: 2,
      });
      expect(mockTx.recordCancel).toHaveBeenCalledWith({
        streamId: "stream-1",
        canceler: "GSENDER",
        txHash: "ghi789",
        timestamp: "1717200000",
      });
    });

    test("returns ok and skips domain write when identity is already processed", async () => {
      mockWithEventTransaction.mockResolvedValueOnce({ alreadyProcessed: true });
      const handler = createStreamCancelHandler(deps);
      const event: SorobanEventInput = {
        ...baseEvent,
        data: {
          stream_id: "stream-1",
          cancelled_by: "GSENDER",
          sender_balance: "4750",
          recipient_balance: "250",
          tx_hash: "ghi789",
        },
      };

      const result = await handler(event);
      expect(result).toEqual({ ok: true });
      expect(mockTx.recordCancel).not.toHaveBeenCalled();
    });
  });

  describe("transactional atomicity and replay safety with StreamRepository", () => {
    test("replaying each stream event twice produces no duplicates or double-counted totals", async () => {
      const fixture = createTransactionalFixture();
      const createdHandler = createStreamCreatedHandler(fixture.deps);
      const fundedHandler = createStreamFundedHandler(fixture.deps);
      const withdrawalHandler = createStreamWithdrawalHandler(fixture.deps);
      const cancelHandler = createStreamCancelHandler(fixture.deps);

      const createdEvent: SorobanEventInput = {
        ...baseEvent,
        id: "200-1",
        topic: ["stream_created"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          recipient: "GRECIPIENT",
          token: "USDC",
          amount: "1000",
          start_time: "10000",
          end_time: "20000",
          tx_hash: "tx-create",
        },
      };

      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.size).toBe(1);
      expect(fixture.getState().streams.get("stream-1")?.totalAmount).toBe("1000");
      expect(fixture.getState().indexedEvents.size).toBe(1);

      const fundedEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 201,
        id: "201-2",
        topic: ["stream_funded"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          amount: "5000",
          token: "USDC",
          tx_hash: "tx-fund",
        },
      };

      expect(await fundedHandler(fundedEvent)).toEqual({ ok: true });
      expect(await fundedHandler(fundedEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.get("stream-1")?.totalAmount).toBe("6000");
      expect(fixture.getState().indexedEvents.size).toBe(2);

      const withdrawalEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 202,
        id: "202-3",
        topic: ["stream_withdrawal"],
        data: {
          stream_id: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          tx_hash: "tx-withdraw",
        },
      };

      expect(await withdrawalHandler(withdrawalEvent)).toEqual({ ok: true });
      expect(await withdrawalHandler(withdrawalEvent)).toEqual({ ok: true });
      expect(fixture.getState().withdrawals).toHaveLength(1);
      expect(fixture.getState().streams.get("stream-1")?.amountWithdrawn).toBe("250");
      expect(fixture.getState().indexedEvents.size).toBe(3);

      const cancelEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 203,
        id: "203-4",
        topic: ["stream_cancel"],
        data: {
          stream_id: "stream-1",
          cancelled_by: "GSENDER",
          tx_hash: "tx-cancel",
        },
      };

      expect(await cancelHandler(cancelEvent)).toEqual({ ok: true });
      expect(await cancelHandler(cancelEvent)).toEqual({ ok: true });
      expect(fixture.getState().cancels).toHaveLength(1);
      expect(fixture.getState().streams.get("stream-1")?.canceled).toBe(true);
      expect(fixture.getState().indexedEvents.size).toBe(4);
    });

    test("rolls back both identity and domain writes when a failure occurs after the domain write", async () => {
      const fixture = createTransactionalFixture();
      const createdHandler = createStreamCreatedHandler(fixture.deps);
      const fundedHandler = createStreamFundedHandler(fixture.deps);
      const withdrawalHandler = createStreamWithdrawalHandler(fixture.deps);
      const cancelHandler = createStreamCancelHandler(fixture.deps);

      const createdEvent: SorobanEventInput = {
        ...baseEvent,
        id: "200-1",
        topic: ["stream_created"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          recipient: "GRECIPIENT",
          token: "USDC",
          amount: "1000",
          start_time: "10000",
          end_time: "20000",
          tx_hash: "tx-create",
        },
      };

      fixture.failNextTransactionAfterDomainWrite(new Error("simulated failure after create"));
      const failedCreate = await createdHandler(createdEvent);
      expect(failedCreate).toEqual({
        ok: false,
        error: "simulated failure after create",
        retriable: true,
      });
      expect(fixture.getState().streams.size).toBe(0);
      expect(fixture.getState().indexedEvents.size).toBe(0);

      // Retrying succeeds cleanly after the transient failure clears.
      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.size).toBe(1);
      expect(fixture.getState().indexedEvents.size).toBe(1);

      const fundedEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 201,
        id: "201-2",
        topic: ["stream_funded"],
        data: {
          stream_id: "stream-1",
          sender: "GSENDER",
          amount: "5000",
          token: "USDC",
          tx_hash: "tx-fund",
        },
      };

      fixture.failNextTransactionAfterDomainWrite(new Error("simulated failure after fund"));
      const failedFund = await fundedHandler(fundedEvent);
      expect(failedFund).toEqual({
        ok: false,
        error: "simulated failure after fund",
        retriable: true,
      });
      expect(fixture.getState().streams.get("stream-1")?.totalAmount).toBe("1000");
      expect(fixture.getState().indexedEvents.size).toBe(1);

      // Retrying after rollback applies the funding exactly once.
      expect(await fundedHandler(fundedEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.get("stream-1")?.totalAmount).toBe("6000");
      expect(fixture.getState().indexedEvents.size).toBe(2);

      const withdrawalEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 202,
        id: "202-3",
        topic: ["stream_withdrawal"],
        data: {
          stream_id: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          tx_hash: "tx-withdraw",
        },
      };

      fixture.failNextTransactionAfterDomainWrite(new Error("simulated failure after withdrawal"));
      const failedWithdrawal = await withdrawalHandler(withdrawalEvent);
      expect(failedWithdrawal).toEqual({
        ok: false,
        error: "simulated failure after withdrawal",
        retriable: true,
      });
      expect(fixture.getState().withdrawals).toHaveLength(0);
      expect(fixture.getState().streams.get("stream-1")?.amountWithdrawn).toBe("0");
      expect(fixture.getState().indexedEvents.size).toBe(2);

      expect(await withdrawalHandler(withdrawalEvent)).toEqual({ ok: true });
      expect(fixture.getState().withdrawals).toHaveLength(1);
      expect(fixture.getState().streams.get("stream-1")?.amountWithdrawn).toBe("250");
      expect(fixture.getState().indexedEvents.size).toBe(3);

      const cancelEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 203,
        id: "203-4",
        topic: ["stream_cancel"],
        data: {
          stream_id: "stream-1",
          cancelled_by: "GSENDER",
          tx_hash: "tx-cancel",
        },
      };

      fixture.failNextTransactionAfterDomainWrite(new Error("simulated failure after cancel"));
      const failedCancel = await cancelHandler(cancelEvent);
      expect(failedCancel).toEqual({
        ok: false,
        error: "simulated failure after cancel",
        retriable: true,
      });
      expect(fixture.getState().cancels).toHaveLength(0);
      expect(fixture.getState().streams.get("stream-1")?.canceled).toBe(false);
      expect(fixture.getState().indexedEvents.size).toBe(3);

      expect(await cancelHandler(cancelEvent)).toEqual({ ok: true });
      expect(fixture.getState().cancels).toHaveLength(1);
      expect(fixture.getState().streams.get("stream-1")?.canceled).toBe(true);
      expect(fixture.getState().indexedEvents.size).toBe(4);
    });
  });

  describe("testnet getEvents fixtures & structured logging", () => {
    test("processes all captured stream fixtures and logs contractId, ledger, and txHash", async () => {
      const logs: Array<Record<string, unknown>> = [];
      const testLogger = createLogger({
        level: "info",
        write: (line) => logs.push(JSON.parse(line) as Record<string, unknown>),
      });
      const fixtureDeps: StreamHandlerDeps = { ...deps, logger: testLogger };

      const created = loadStreamFixture("stream-created.json");
      const funded = loadStreamFixture("stream-funded.json");
      const withdrawal = loadStreamFixture("stream-withdrawal.json");
      const cancel = loadStreamFixture("stream-cancel.json");

      expect(await createStreamCreatedHandler(fixtureDeps)(created)).toEqual({ ok: true });
      expect(await createStreamFundedHandler(fixtureDeps)(funded)).toEqual({ ok: true });
      expect(await createStreamWithdrawalHandler(fixtureDeps)(withdrawal)).toEqual({ ok: true });
      expect(await createStreamCancelHandler(fixtureDeps)(cancel)).toEqual({ ok: true });

      expect(logs).toHaveLength(4);
      for (const entry of logs) {
        expect(entry.contractId).toBe("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
        expect(typeof entry.ledger).toBe("number");
        expect(typeof entry.txHash).toBe("string");
      }
    });
  });
});
