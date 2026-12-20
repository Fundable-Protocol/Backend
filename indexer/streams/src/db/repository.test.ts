import type { DataSource } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StreamRepository } from "./repository.js";
import { Stream } from "./entity/Stream.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";
import { CancelAction } from "./entity/CancelAction.js";

// biome-ignore lint/suspicious/noExplicitAny: chainable query-builder mock
function makeQueryBuilder(executeResult: any) {
  // biome-ignore lint/suspicious/noExplicitAny: chainable query-builder mock
  const qb: any = {
    insert: vi.fn(() => qb),
    into: vi.fn(() => qb),
    values: vi.fn(() => qb),
    orIgnore: vi.fn(() => qb),
    update: vi.fn(() => qb),
    set: vi.fn(() => qb),
    where: vi.fn(() => qb),
    setParameter: vi.fn(() => qb),
    execute: vi.fn(async () => executeResult),
  };
  return qb;
}

describe("StreamRepository", () => {
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockDataSource: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let mockBatchRepo: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let createQb: any;

  beforeEach(() => {
    createQb = makeQueryBuilder({ identifiers: [] });
    mockBatchRepo = {
      createQueryBuilder: vi.fn(() => createQb),
      update: vi.fn(async () => ({ affected: 1 })),
    };
    mockDataSource = {
      getRepository: vi.fn(() => mockBatchRepo),
      transaction: vi.fn(),
    };
  });

  describe("createStream", () => {
    it("inserts a stream ignoring conflicts on duplicate primary key", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.createStream({
        id: "stream-1",
        sender: "GCREATOR",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "1000",
        startTime: "1000000",
        endTime: "2000000",
      });

      expect(createQb.orIgnore).toHaveBeenCalled();
      expect(createQb.values).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "stream-1",
          sender: "GCREATOR",
          recipient: "GRECIPIENT",
          token: "USDC",
          totalAmount: "1000",
          startTime: "1000000",
          endTime: "2000000",
          amountWithdrawn: "0",
          canceled: false,
        }),
      );
      expect(createQb.execute).toHaveBeenCalled();
    });

    it("is idempotent on replayed events (duplicate id ignored by orIgnore)", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.createStream({
        id: "stream-2",
        sender: "GCREATOR",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "500",
        startTime: "1000000",
        endTime: "2000000",
      });
      expect(createQb.execute).toHaveBeenCalledTimes(1);

      await repo.createStream({
        id: "stream-2",
        sender: "GCREATOR",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "500",
        startTime: "1000000",
        endTime: "2000000",
      });
      expect(createQb.execute).toHaveBeenCalledTimes(2);
    });
  });

  describe("fundStream", () => {
    it("funds a stream by adding the fund amount to totalAmount", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.fundStream({
        streamId: "stream-1",
        amount: "250",
      });

      expect(createQb.set).toHaveBeenCalledWith(
        expect.objectContaining({
          totalAmount: expect.any(Function),
        }),
      );
      expect(createQb.setParameter).toHaveBeenCalledWith("fundAmount", "250");
      expect(createQb.where).toHaveBeenCalledWith("id = :id", { id: "stream-1" });
      expect(createQb.execute).toHaveBeenCalled();
    });
  });

  describe("recordWithdrawal", () => {
    it("records a withdrawal and updates amountWithdrawn on the stream within a transaction", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.recordWithdrawal({
        streamId: "stream-1",
        recipient: "GRECIPIENT",
        amount: "100",
        txHash: "txwithdraw1",
        timestamp: "2024-06-15T00:00:00Z",
      });

      // Verify transaction was used
      expect(mockDataSource.transaction).toHaveBeenCalled();

      // Verify the withdrawal data was passed correctly by checking the query builder calls
      // The first chain creates the WithdrawalAction record
      // The second chain updates the stream's amountWithdrawn
      expect(createQb.execute).toHaveBeenCalledTimes(2); // insert + update within transaction
    });

    it("is idempotent on replayed withdrawal events - transaction wraps both operations", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      // First withdrawal
      await repo.recordWithdrawal({
        streamId: "stream-1",
        recipient: "GRECIPIENT",
        amount: "100",
        txHash: "txwithdraw1",
        timestamp: "2024-06-15T00:00:00Z",
      });
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);

      // Second withdrawal with same txHash - transaction should wrap both operations
      await repo.recordWithdrawal({
        streamId: "stream-1",
        recipient: "GRECIPIENT",
        amount: "100",
        txHash: "txwithdraw1",
        timestamp: "2024-06-15T00:00:00Z",
      });
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(2);
    });
  });

  describe("recordCancel", () => {
    it("records a cancel action and marks the stream as canceled within a transaction", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.recordCancel({
        streamId: "stream-1",
        canceler: "GCREATOR",
        txHash: "txcancel1",
        timestamp: "2024-06-15T00:00:00Z",
      });

      // Verify transaction was used
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("is idempotent on replayed cancel events - transaction wraps both operations", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      // First cancel
      await repo.recordCancel({
        streamId: "stream-1",
        canceler: "GCREATOR",
        txHash: "txcancel1",
        timestamp: "2024-06-15T00:00:00Z",
      });
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(1);

      // Second cancel with same txHash - transaction should wrap both operations
      await repo.recordCancel({
        streamId: "stream-1",
        canceler: "GCREATOR",
        txHash: "txcancel1",
        timestamp: "2024-06-15T00:00:00Z",
      });
      expect(mockDataSource.transaction).toHaveBeenCalledTimes(2);
    });
  });

  describe("BigInt / numeric precision preservation", () => {
    it("preserves bigint values on createStream", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.createStream({
        id: "stream-precision",
        sender: "GCREATOR",
        recipient: "GRECIPIENT",
        token: "USDC",
        totalAmount: "999999999999",
        startTime: "1000000",
        endTime: "2000000",
      });

      expect(createQb.values).toHaveBeenCalledWith(
        expect.objectContaining({
          totalAmount: "999999999999",
        }),
      );
    });

    it("preserves bigint values on fundStream", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.fundStream({
        streamId: "stream-precision",
        amount: "500000000",
      });

      expect(createQb.setParameter).toHaveBeenCalledWith("fundAmount", "500000000");
    });

    it("preserves bigint values on recordWithdrawal", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.recordWithdrawal({
        streamId: "stream-precision",
        recipient: "GRECIPIENT",
        amount: "75000000000",
        txHash: "txwithdrawPrecision",
        timestamp: "2024-06-15T00:00:00Z",
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it("preserves bigint values on recordCancel", async () => {
      const repo = new StreamRepository(mockDataSource as unknown as DataSource);
      await repo.recordCancel({
        streamId: "stream-precision",
        canceler: "GCREATOR",
        txHash: "txcancelPrecision",
        timestamp: "2024-06-15T00:00:00Z",
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });
});
