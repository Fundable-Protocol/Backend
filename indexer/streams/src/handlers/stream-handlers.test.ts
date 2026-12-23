import { IndexedEvent, type SorobanEventInput } from "@fundable-indexer/common";
import type { DataSource, EntityManager } from "typeorm";
import { describe, expect, test } from "vitest";

import { CancelAction } from "../db/entity/CancelAction.js";
import { Stream } from "../db/entity/Stream.js";
import { StreamStatus } from "../db/entity/StreamStatus.js";
import { WithdrawalAction } from "../db/entity/WithdrawalAction.js";
import { StreamRepository } from "../db/repository.js";
import { createStreamCancelHandler } from "./stream-cancel.handler.js";
import { createStreamCreatedHandler } from "./stream-created.handler.js";
import { createStreamFundedHandler } from "./stream-funded.handler.js";
import { createStreamWithdrawalHandler } from "./stream-withdrawal.handler.js";
import type { StreamHandlerDeps } from "./persistence.js";

const baseEvent: SorobanEventInput = {
  contractId: "CSTREAM123",
  ledger: 200,
  ledgerClosedAt: "2024-06-01T00:00:00Z",
  topic: ["stream_funded"],
  data: {},
  id: "0000000523986165760-0000000002",
  pagingToken: "0000000523986165760-0000000002",
};

interface StreamRow {
  id: string;
  contractId: string;
  sender: string;
  recipient: string;
  token: string;
  depositedAmount: string;
  withdrawnAmount: string;
  startTime: string;
  stopTime: string;
  status: StreamStatus;
  ledger: number;
  ledgerClosedAt: string;
}

interface TransactionalFixtureState {
  indexedEvents: Map<
    string,
    { contractId: string; ledgerNumber: number; txHash: string; eventIndex: number }
  >;
  streams: Map<string, StreamRow>;
  withdrawals: Array<{
    streamId: string;
    recipient: string;
    amount: string;
    transactionHash: string;
    ledger: number;
    ledgerClosedAt: string;
  }>;
  cancels: Array<{
    streamId: string;
    cancelledBy: string;
    senderBalance: string;
    recipientBalance: string;
    transactionHash: string;
    ledger: number;
    ledgerClosedAt: string;
  }>;
}

/**
 * In-memory stand-in for the TypeORM query builder used by StreamRepository,
 * so the handlers run their real transactional path without a database.
 */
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
              const existing = target.streams.get(id);
              const next: StreamRow = {
                id,
                contractId: String(values.contractId ?? ""),
                sender: String(values.sender),
                recipient: String(values.recipient),
                token: String(values.token),
                depositedAmount: String(values.depositedAmount ?? "0"),
                withdrawnAmount: String(values.withdrawnAmount ?? "0"),
                startTime: String(values.startTime),
                stopTime: String(values.stopTime),
                status: (values.status as StreamStatus) ?? StreamStatus.ACTIVE,
                ledger: Number(values.ledger ?? 0),
                ledgerClosedAt: String(values.ledgerClosedAt ?? ""),
              };
              // ON CONFLICT DO NOTHING: a replayed create keeps the stored row.
              if (!existing || !ignoreConflict) {
                target.streams.set(id, existing && ignoreConflict ? existing : next);
              }
            } else if (entity === WithdrawalAction) {
              target.withdrawals.push({
                streamId: String(values.streamId),
                recipient: String(values.recipient),
                amount: String(values.amount),
                transactionHash: String(values.transactionHash),
                ledger: Number(values.ledger),
                ledgerClosedAt: String(values.ledgerClosedAt),
              });
            } else if (entity === CancelAction) {
              target.cancels.push({
                streamId: String(values.streamId),
                cancelledBy: String(values.cancelledBy),
                senderBalance: String(values.senderBalance),
                recipientBalance: String(values.recipientBalance),
                transactionHash: String(values.transactionHash),
                ledger: Number(values.ledger),
                ledgerClosedAt: String(values.ledgerClosedAt),
              });
            }
          } else if (kind === "update" && entity === Stream) {
            const stream = target.streams.get(String(params.id));
            if (stream) {
              if (typeof updates.depositedAmount === "function") {
                stream.depositedAmount = (
                  BigInt(stream.depositedAmount) + BigInt(String(params.fundAmount))
                ).toString();
              }
              if (typeof updates.withdrawnAmount === "function") {
                stream.withdrawnAmount = (
                  BigInt(stream.withdrawnAmount) + BigInt(String(params.withdrawalAmount))
                ).toString();
                if (
                  typeof updates.status === "function" &&
                  stream.status !== StreamStatus.CANCELLED &&
                  BigInt(stream.withdrawnAmount) >= BigInt(stream.depositedAmount)
                ) {
                  stream.status = StreamStatus.COMPLETED;
                }
              }
              if (typeof updates.status === "string") {
                stream.status = updates.status as StreamStatus;
              }
              if (typeof updates.ledger === "number") {
                stream.ledger = updates.ledger;
              }
              if (typeof updates.ledgerClosedAt === "string") {
                stream.ledgerClosedAt = updates.ledgerClosedAt;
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
  describe("payload validation", () => {
    test("created returns a non-retriable error and opens no transaction for invalid payload", async () => {
      const fixture = createTransactionalFixture();
      const handler = createStreamCreatedHandler(fixture.deps);
      const result = await handler({ ...baseEvent, data: { sender: "GSENDER" } });
      expect(result).toMatchObject({ ok: false, retriable: false });
      expect(fixture.getState().indexedEvents.size).toBe(0);
    });

    test("funded rejects a payload without token", async () => {
      const fixture = createTransactionalFixture();
      const handler = createStreamFundedHandler(fixture.deps);
      const result = await handler({
        ...baseEvent,
        data: { stream_id: "stream-1", sender: "GSENDER", amount: "5000", tx_hash: "tx-f" },
      });
      expect(result).toMatchObject({ ok: false, retriable: false });
    });

    test("withdrawal rejects a payload without transaction hash", async () => {
      const fixture = createTransactionalFixture();
      const handler = createStreamWithdrawalHandler(fixture.deps);
      const result = await handler({
        ...baseEvent,
        data: { stream_id: "stream-1", recipient: "GRECIPIENT", amount: "250" },
      });
      expect(result).toMatchObject({ ok: false, retriable: false });
    });

    test("cancel rejects a payload without cancelledBy", async () => {
      const fixture = createTransactionalFixture();
      const handler = createStreamCancelHandler(fixture.deps);
      const result = await handler({
        ...baseEvent,
        data: { stream_id: "stream-1", tx_hash: "tx-c" },
      });
      expect(result).toMatchObject({ ok: false, retriable: false });
    });
  });

  describe("transactional writes and replay safety", () => {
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

    test("replaying each stream event twice produces no duplicates or double-counted totals", async () => {
      const fixture = createTransactionalFixture();
      const createdHandler = createStreamCreatedHandler(fixture.deps);
      const fundedHandler = createStreamFundedHandler(fixture.deps);
      const withdrawalHandler = createStreamWithdrawalHandler(fixture.deps);
      const cancelHandler = createStreamCancelHandler(fixture.deps);

      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.size).toBe(1);
      expect(fixture.getState().streams.get("stream-1")?.depositedAmount).toBe("1000");
      expect(fixture.getState().streams.get("stream-1")?.contractId).toBe("CSTREAM123");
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
      expect(fixture.getState().streams.get("stream-1")?.depositedAmount).toBe("6000");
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
      expect(fixture.getState().streams.get("stream-1")?.withdrawnAmount).toBe("250");
      expect(fixture.getState().indexedEvents.size).toBe(3);

      const cancelEvent: SorobanEventInput = {
        ...baseEvent,
        ledger: 203,
        id: "203-4",
        topic: ["stream_cancel"],
        data: {
          stream_id: "stream-1",
          cancelled_by: "GSENDER",
          sender_balance: "4750",
          recipient_balance: "250",
          tx_hash: "tx-cancel",
        },
      };

      expect(await cancelHandler(cancelEvent)).toEqual({ ok: true });
      expect(await cancelHandler(cancelEvent)).toEqual({ ok: true });
      expect(fixture.getState().cancels).toHaveLength(1);
      expect(fixture.getState().cancels[0]).toMatchObject({
        cancelledBy: "GSENDER",
        senderBalance: "4750",
        recipientBalance: "250",
        transactionHash: "tx-cancel",
      });
      expect(fixture.getState().streams.get("stream-1")?.status).toBe(StreamStatus.CANCELLED);
      expect(fixture.getState().indexedEvents.size).toBe(4);
    });

    test("marks a fully withdrawn stream COMPLETED", async () => {
      const fixture = createTransactionalFixture();
      const createdHandler = createStreamCreatedHandler(fixture.deps);
      const withdrawalHandler = createStreamWithdrawalHandler(fixture.deps);

      await createdHandler(createdEvent);
      expect(
        await withdrawalHandler({
          ...baseEvent,
          ledger: 202,
          id: "202-3",
          data: {
            stream_id: "stream-1",
            recipient: "GRECIPIENT",
            amount: "1000",
            tx_hash: "tx-withdraw",
          },
        }),
      ).toEqual({ ok: true });

      expect(fixture.getState().streams.get("stream-1")?.status).toBe(StreamStatus.COMPLETED);
    });

    test("rolls back both identity and domain writes when a failure occurs after the domain write", async () => {
      const fixture = createTransactionalFixture();
      const createdHandler = createStreamCreatedHandler(fixture.deps);

      fixture.failNextTransactionAfterDomainWrite(new Error("simulated failure after create"));
      const failedCreate = await createdHandler(createdEvent);
      expect(failedCreate).toEqual({
        ok: false,
        error: "simulated failure after create",
        retriable: true,
      });
      expect(fixture.getState().streams.size).toBe(0);
      expect(fixture.getState().indexedEvents.size).toBe(0);

      // The same event can be applied again once the failure is gone.
      expect(await createdHandler(createdEvent)).toEqual({ ok: true });
      expect(fixture.getState().streams.size).toBe(1);
      expect(fixture.getState().indexedEvents.size).toBe(1);
    });
  });
});
