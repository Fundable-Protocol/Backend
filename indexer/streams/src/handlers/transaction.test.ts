import type { EntityManager } from "typeorm";
import { describe, expect, it, vi } from "vitest";
import type { StreamPersistence } from "../db/repository.js";
import { createStreamCreatedHandler } from "./stream-created.handler.js";

describe("streams transactional handler", () => {
  it("writes through the claimed transaction manager", async () => {
    const query = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      orIgnore: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue({}),
    };
    const manager = { getRepository: vi.fn(() => ({ createQueryBuilder: () => query })) };
    const events = {
      isEventProcessed: vi.fn(),
      recordEventProcessed: vi.fn(),
      processOnce: vi.fn(
        async (_identity: unknown, work: (manager: EntityManager) => Promise<void>) => {
          await work(manager as unknown as EntityManager);
          return true;
        },
      ),
    };
    const persistence = {} as StreamPersistence;
    const handler = createStreamCreatedHandler({ streams: persistence, events });
    const result = await handler({
      contractId: "C1",
      ledger: 10,
      ledgerClosedAt: "2024-01-01T00:00:00Z",
      id: "0000000000000000010-0000000001",
      pagingToken: "p1",
      topic: [],
      data: {
        streamId: "s1",
        sender: "G1",
        recipient: "G2",
        token: "T",
        amount: "10",
        startTime: "1",
        endTime: "2",
        transactionHash: "tx1",
      },
    });
    expect(result).toEqual({ ok: true });
    expect(events.processOnce).toHaveBeenCalledWith(
      { contractId: "C1", ledgerNumber: 10, txHash: "tx1", eventIndex: 1 },
      expect.any(Function),
    );
    expect(manager.getRepository).toHaveBeenCalledTimes(1);
    expect(query.execute).toHaveBeenCalledTimes(1);
  });
});
