import { type DataSource, InsertQueryBuilder, Repository } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IndexedEvent } from "./entity/IndexedEvent.js";
import { EventRepository } from "./repository.js";

describe("EventRepository", () => {
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockDataSource: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockRepo: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockQueryBuilder: any;

  beforeEach(() => {
    mockQueryBuilder = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      orIgnore: vi.fn().mockReturnThis(),
      returning: vi.fn().mockReturnThis(),
      execute: vi.fn(),
    };

    mockRepo = {
      count: vi.fn(),
      createQueryBuilder: vi.fn(() => mockQueryBuilder),
      findOne: vi.fn(),
      find: vi.fn(),
      update: vi.fn(),
    };

    mockDataSource = {
      getRepository: vi.fn(() => mockRepo),
      query: vi.fn(),
    };
  });

  it("should return true if event is processed", async () => {
    mockRepo.count.mockResolvedValue(1);
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    const isProcessed = await repo.isEventProcessed("contract1", 100, "txHash1", 0);

    expect(isProcessed).toBe(true);
    expect(mockRepo.count).toHaveBeenCalledWith({
      where: {
        contractId: "contract1",
        ledgerNumber: 100,
        txHash: "txHash1",
        eventIndex: 0,
      },
    });
  });

  it("should record event successfully", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    mockQueryBuilder.execute.mockResolvedValue({});

    const result = await repo.recordEventProcessed("contract1", 100, "txHash1", 0);

    expect(result).toBe(true);
    expect(mockQueryBuilder.values).toHaveBeenCalledWith({
      contractId: "contract1",
      ledgerNumber: 100,
      txHash: "txHash1",
      eventIndex: 0,
    });
    expect(mockQueryBuilder.orIgnore).toHaveBeenCalledWith("uq_indexed_event_identity");
  });

  it("should catch unique constraint errors and return false", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    mockQueryBuilder.execute.mockRejectedValue(new Error("unique constraint violation"));

    const result = await repo.recordEventProcessed("contract1", 100, "txHash1", 0);
    expect(result).toBe(false);
  });

  it("records a failed event with full raw payload and error stack", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    const row = { id: "row-1", retryCount: 1 };
    mockDataSource.query.mockResolvedValue([row]);
    const error = new Error("decode failed");

    const result = await repo.recordFailedEvent({
      contractId: "contract1",
      ledger: 100,
      txHash: "txHash1",
      eventIndex: 0,
      rawPayload: { topic: ["transfer"], value: "42" },
      error,
    });

    expect(result).toBe(row);
    const [sql, params] = mockDataSource.query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT ("contractId", "ledger", "txHash", "eventIndex")');
    expect(sql).toContain('"retryCount" = "failed_indexed_event"."retryCount" + 1');
    expect(params).toEqual([
      "contract1",
      100,
      "txHash1",
      0,
      JSON.stringify({ topic: ["transfer"], value: "42" }),
      "decode failed",
      error.stack,
    ]);
  });

  it("replays a quarantined event and marks it resolved on success", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    mockRepo.findOne.mockResolvedValue({
      id: "row-1",
      rawPayload: { topic: ["transfer"] },
      resolvedAt: null,
    });
    mockRepo.update.mockResolvedValue({});
    const handler = vi.fn().mockResolvedValue(undefined);

    const result = await repo.replayFailedEvent(
      { contractId: "contract1", ledger: 100, txHash: "txHash1", eventIndex: 0 },
      handler,
    );

    expect(result).toBe(true);
    expect(handler).toHaveBeenCalledWith({ topic: ["transfer"] });
    expect(mockRepo.update).toHaveBeenCalledWith({ id: "row-1" }, { resolvedAt: expect.any(Date) });
  });

  it("records the attempt and rethrows when replay fails again", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    mockRepo.findOne.mockResolvedValue({
      id: "row-1",
      rawPayload: { topic: ["transfer"] },
      resolvedAt: null,
    });
    mockDataSource.query.mockResolvedValue([{ id: "row-1", retryCount: 2 }]);
    const handler = vi.fn().mockRejectedValue(new Error("still broken"));

    await expect(
      repo.replayFailedEvent(
        { contractId: "contract1", ledger: 100, txHash: "txHash1", eventIndex: 0 },
        handler,
      ),
    ).rejects.toThrow("still broken");
    // The failed replay is persisted (retryCount increment upsert), not skipped.
    expect(mockDataSource.query).toHaveBeenCalledTimes(1);
    expect(mockRepo.update).not.toHaveBeenCalled();
  });

  it("returns false when there is no unresolved quarantined event", async () => {
    const repo = new EventRepository(mockDataSource as unknown as DataSource);
    mockRepo.findOne.mockResolvedValue(null);
    const handler = vi.fn();

    const result = await repo.replayFailedEvent(
      { contractId: "contract1", ledger: 100, txHash: "txHash1", eventIndex: 0 },
      handler,
    );

    expect(result).toBe(false);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("EventRepository claimEvent", () => {
  it("only claims newly inserted identities", async () => {
    const query = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      orIgnore: vi.fn().mockReturnThis(),
      returning: vi.fn().mockReturnThis(),
      execute: vi
        .fn()
        .mockResolvedValueOnce({ raw: [{ id: "new" }] })
        .mockResolvedValueOnce({ raw: [] }),
    };
    const source = { getRepository: () => ({ createQueryBuilder: () => query }) };
    const repo = new EventRepository(source as unknown as DataSource);
    expect(await repo.claimEvent("contract", 10, "tx", 1)).toBe(true);
    expect(await repo.claimEvent("contract", 10, "tx", 1)).toBe(false);
    expect(query.returning).toHaveBeenCalledWith("id");
  });
});
