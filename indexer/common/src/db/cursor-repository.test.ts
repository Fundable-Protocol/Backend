import type { DataSource } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CursorRepository } from "./cursor-repository.js";
import { LedgerCursorEntity } from "./entity/LedgerCursor.js";

function makeRow(overrides: Partial<LedgerCursorEntity> = {}): LedgerCursorEntity {
  return {
    id: 1n,
    source: "testnet",
    domain: "streams",
    lastLedgerSeq: 100n,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("CursorRepository", () => {
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockDataSource: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock repository
  let mockRepo: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock query builder
  let mockQueryBuilder: any;

  beforeEach(() => {
    mockQueryBuilder = {
      insert: vi.fn().mockReturnThis(),
      into: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      orIgnore: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      execute: vi.fn().mockResolvedValue({}),
    };

    mockRepo = {
      findOne: vi.fn(),
      createQueryBuilder: vi.fn(() => mockQueryBuilder),
    };

    mockDataSource = {
      getRepository: vi.fn(() => mockRepo),
    };
  });

  function createRepository(): CursorRepository {
    return new CursorRepository(mockDataSource as unknown as DataSource);
  }

  describe("getCursor", () => {
    it("returns the cursor when the row exists", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow());
      const repo = createRepository();

      const cursor = await repo.getCursor("testnet", "streams");

      expect(mockDataSource.getRepository).toHaveBeenCalledWith(LedgerCursorEntity);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { source: "testnet", domain: "streams" },
      });
      expect(cursor).toEqual({
        id: 1n,
        source: "testnet",
        domain: "streams",
        lastLedgerSeq: 100n,
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-01T00:00:00Z"),
      });
    });

    it("returns null when the cursor does not exist", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const repo = createRepository();

      await expect(repo.getCursor("testnet", "streams")).resolves.toBeNull();
    });

    it("returns null ledger sequence when the cursor is not yet advanced", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: null }));
      const repo = createRepository();

      const cursor = await repo.getCursor("testnet", "streams");

      expect(cursor?.lastLedgerSeq).toBeNull();
    });

    it("rejects an empty source or domain", async () => {
      const repo = createRepository();

      await expect(repo.getCursor("", "streams")).rejects.toThrow("source must not be empty");
      await expect(repo.getCursor("testnet", "  ")).rejects.toThrow("domain must not be empty");
      expect(mockRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe("initializeCursor", () => {
    it("inserts a new row and returns it", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: 10n }));
      const repo = createRepository();

      const cursor = await repo.initializeCursor("testnet", "streams", 10n);

      expect(mockQueryBuilder.into).toHaveBeenCalledWith(LedgerCursorEntity);
      expect(mockQueryBuilder.values).toHaveBeenCalledWith({
        source: "testnet",
        domain: "streams",
        lastLedgerSeq: 10n,
      });
      expect(mockQueryBuilder.orIgnore).toHaveBeenCalled();
      expect(mockQueryBuilder.execute).toHaveBeenCalled();
      expect(cursor.lastLedgerSeq).toBe(10n);
    });

    it("defaults the ledger sequence to null", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: null }));
      const repo = createRepository();

      const cursor = await repo.initializeCursor("testnet", "streams");

      expect(mockQueryBuilder.values).toHaveBeenCalledWith({
        source: "testnet",
        domain: "streams",
        lastLedgerSeq: null,
      });
      expect(cursor.lastLedgerSeq).toBeNull();
    });

    it("keeps an existing cursor unchanged", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: 500n }));
      const repo = createRepository();

      const cursor = await repo.initializeCursor("testnet", "streams", 10n);

      expect(mockQueryBuilder.orIgnore).toHaveBeenCalled();
      expect(cursor.lastLedgerSeq).toBe(500n);
    });

    it("throws when the row is missing after insert", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const repo = createRepository();

      await expect(repo.initializeCursor("testnet", "streams", 10n)).rejects.toThrow(
        "was not found after initialize",
      );
    });

    it("rejects a negative ledger sequence", async () => {
      const repo = createRepository();

      await expect(repo.initializeCursor("testnet", "streams", -1n)).rejects.toThrow(
        "lastLedgerSeq must be >= 0",
      );
      expect(mockQueryBuilder.execute).not.toHaveBeenCalled();
    });
  });

  describe("updateCursor", () => {
    it("advances an existing cursor", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: 200n }));
      const repo = createRepository();

      const cursor = await repo.updateCursor("testnet", "streams", 200n);

      expect(mockQueryBuilder.update).toHaveBeenCalledWith(LedgerCursorEntity);
      expect(mockQueryBuilder.set).toHaveBeenCalledWith({
        lastLedgerSeq: 200n,
        updatedAt: expect.any(Function),
      });
      expect(mockQueryBuilder.where).toHaveBeenCalledWith("source = :source AND domain = :domain", {
        source: "testnet",
        domain: "streams",
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(last_ledger_seq IS NULL OR last_ledger_seq < :lastLedgerSeq)",
        { lastLedgerSeq: 200n },
      );
      expect(cursor.lastLedgerSeq).toBe(200n);
    });

    it("returns the stored cursor when the new sequence is stale", async () => {
      mockRepo.findOne.mockResolvedValue(makeRow({ lastLedgerSeq: 500n }));
      const repo = createRepository();

      const cursor = await repo.updateCursor("testnet", "streams", 100n);

      expect(cursor.lastLedgerSeq).toBe(500n);
    });

    it("throws when the cursor does not exist", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const repo = createRepository();

      await expect(repo.updateCursor("testnet", "streams", 100n)).rejects.toThrow(
        "does not exist; initialize it first",
      );
    });

    it("rejects a negative ledger sequence", async () => {
      const repo = createRepository();

      await expect(repo.updateCursor("testnet", "streams", -5n)).rejects.toThrow(
        "lastLedgerSeq must be >= 0",
      );
      expect(mockQueryBuilder.execute).not.toHaveBeenCalled();
    });
  });
});
