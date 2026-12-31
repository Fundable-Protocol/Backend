import { Brackets, type DataSource } from "typeorm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Stream } from "./entity/Stream.js";
import { StreamStatus } from "./entity/StreamStatus.js";
import { MAX_PAGE_SIZE, STREAM_STATUS_SQL, StreamRepository } from "./repository.js";

const makeStream = (overrides: Partial<Stream> = {}): Stream =>
  ({
    id: "s1",
    contractId: "CSTREAM",
    sender: "GSENDER",
    recipient: "GRECIPIENT",
    token: "USDC",
    depositedAmount: "1000",
    withdrawnAmount: "0",
    startTime: "1000",
    stopTime: "2000",
    status: StreamStatus.ACTIVE,
    ledger: 100,
    ledgerClosedAt: "2024-06-01T00:00:00Z",
    cliffTime: null,
    pausedAt: null,
    canceledAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...overrides,
  }) as Stream;

/** Records the WHERE fragments a Brackets callback adds so they can be asserted. */
const expandBrackets = (brackets: Brackets): string[] => {
  const added: string[] = [];
  const sub = {
    orWhere: (sql: string) => {
      added.push(sql);
      return sub;
    },
  };
  brackets.whereFactory(sub as never);
  return added;
};

describe("StreamRepository", () => {
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let qb: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let ormRepo: any;
  // biome-ignore lint/suspicious/noExplicitAny: mock objects
  let manager: any;
  let repo: StreamRepository;

  beforeEach(() => {
    qb = {};
    for (const method of [
      "andWhere",
      "orderBy",
      "addOrderBy",
      "skip",
      "take",
      "select",
      "addSelect",
      "groupBy",
      "insert",
      "into",
      "values",
      "orIgnore",
      "update",
      "set",
      "where",
    ]) {
      qb[method] = vi.fn().mockReturnValue(qb);
    }
    qb.getManyAndCount = vi.fn().mockResolvedValue([[], 0]);
    qb.getMany = vi.fn().mockResolvedValue([]);
    qb.getRawMany = vi.fn().mockResolvedValue([]);
    qb.execute = vi.fn().mockResolvedValue({});

    ormRepo = {
      createQueryBuilder: vi.fn(() => qb),
      findOne: vi.fn().mockResolvedValue(null),
    };
    manager = { createQueryBuilder: vi.fn(() => qb) };

    const dataSource = {
      getRepository: vi.fn(() => ormRepo),
      manager,
      transaction: vi.fn((work: (m: unknown) => Promise<void>) => work(manager)),
    };
    repo = new StreamRepository(dataSource as unknown as DataSource);
  });

  describe("listStreams", () => {
    test("defaults to page 1 of 20, newest first with a stable tie-breaker", async () => {
      qb.getManyAndCount.mockResolvedValue([[makeStream()], 1]);

      const page = await repo.listStreams();

      expect(ormRepo.createQueryBuilder).toHaveBeenCalledWith("stream");
      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(qb.orderBy).toHaveBeenCalledWith("stream.createdAt", "DESC");
      expect(qb.addOrderBy).toHaveBeenCalledWith("stream.id", "ASC");
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.take).toHaveBeenCalledWith(20);
      expect(page).toEqual({
        items: [makeStream()],
        total: 1,
        page: 1,
        pageSize: 20,
        hasMore: false,
      });
    });

    test("applies sender, recipient and token filters as bound parameters", async () => {
      await repo.listStreams({ sender: "GA", recipient: "GB", token: "USDC" });

      expect(qb.andWhere).toHaveBeenCalledWith(`"stream"."sender" = :sender`, { sender: "GA" });
      expect(qb.andWhere).toHaveBeenCalledWith(`"stream"."recipient" = :recipient`, {
        recipient: "GB",
      });
      expect(qb.andWhere).toHaveBeenCalledWith(`"stream"."token" = :token`, { token: "USDC" });
    });

    test("filters by a single status", async () => {
      await repo.listStreams({ status: "cancelled" });

      const brackets = qb.andWhere.mock.calls[0][0];
      expect(brackets).toBeInstanceOf(Brackets);
      expect(expandBrackets(brackets)).toEqual([STREAM_STATUS_SQL.cancelled]);
    });

    test("ORs multiple statuses and drops duplicates", async () => {
      await repo.listStreams({ status: ["active", "paused", "active"] });

      expect(expandBrackets(qb.andWhere.mock.calls[0][0])).toEqual([
        STREAM_STATUS_SQL.active,
        STREAM_STATUS_SQL.paused,
      ]);
    });

    test("computes offset and hasMore from page and pageSize", async () => {
      qb.getManyAndCount.mockResolvedValue([[makeStream(), makeStream({ id: "s2" })], 7]);

      const page = await repo.listStreams({ page: 3, pageSize: 2 });

      expect(qb.skip).toHaveBeenCalledWith(4);
      expect(qb.take).toHaveBeenCalledWith(2);
      expect(page).toMatchObject({ total: 7, page: 3, pageSize: 2, hasMore: true });
    });

    test("reports no more pages on the last page", async () => {
      qb.getManyAndCount.mockResolvedValue([[makeStream()], 7]);
      expect((await repo.listStreams({ page: 4, pageSize: 2 })).hasMore).toBe(false);
    });

    test("caps pageSize", async () => {
      const page = await repo.listStreams({ pageSize: 10_000 });
      expect(qb.take).toHaveBeenCalledWith(MAX_PAGE_SIZE);
      expect(page.pageSize).toBe(MAX_PAGE_SIZE);
    });

    test.each([
      [{ page: 0 }, /page must be a positive integer/],
      [{ page: 1.5 }, /page must be a positive integer/],
      [{ pageSize: -1 }, /pageSize must be a positive integer/],
      [{ status: "frozen" as never }, /Unknown stream status: frozen/],
    ])("rejects invalid input %j", async (filter, message) => {
      await expect(repo.listStreams(filter)).rejects.toThrow(message);
      expect(qb.getManyAndCount).not.toHaveBeenCalled();
    });
  });

  describe("status SQL", () => {
    test("maps each status bucket to the stored status column", () => {
      expect(STREAM_STATUS_SQL.completed).toBe(`("stream"."status" = 'COMPLETED')`);
      expect(STREAM_STATUS_SQL.active).toBe(
        `("stream"."status" = 'ACTIVE' AND "stream"."pausedAt" IS NULL)`,
      );
      expect(STREAM_STATUS_SQL.paused).toContain(`"stream"."pausedAt" IS NOT NULL`);
      expect(STREAM_STATUS_SQL.cancelled).toBe(`"stream"."status" = 'CANCELLED'`);
    });
  });

  describe("getActiveTvl", () => {
    test("sums remaining balances of active and paused streams per token as strings", async () => {
      qb.getRawMany.mockResolvedValue([
        { token: "USDC", tvl: "123456789012345678901", streamCount: "3" },
        { token: "XLM", tvl: "0", streamCount: "1" },
      ]);

      const tvl = await repo.getActiveTvl({ recipient: "GB" });

      expect(qb.andWhere).toHaveBeenCalledWith(`"stream"."recipient" = :recipient`, {
        recipient: "GB",
      });
      const statusBrackets = qb.andWhere.mock.calls.at(-1)[0];
      expect(expandBrackets(statusBrackets)).toEqual([
        STREAM_STATUS_SQL.active,
        STREAM_STATUS_SQL.paused,
      ]);
      expect(qb.addSelect).toHaveBeenCalledWith(
        `COALESCE(SUM("stream"."depositedAmount" - "stream"."withdrawnAmount"), 0)::text`,
        "tvl",
      );
      expect(qb.groupBy).toHaveBeenCalledWith(`"stream"."token"`);
      expect(tvl).toEqual([
        { token: "USDC", tvl: "123456789012345678901", streamCount: 3 },
        { token: "XLM", tvl: "0", streamCount: 1 },
      ]);
    });

    test("rejects a non-integer aggregate instead of passing it through", async () => {
      qb.getRawMany.mockResolvedValue([{ token: "USDC", tvl: "1.5", streamCount: "1" }]);
      await expect(repo.getActiveTvl()).rejects.toThrow(/tvl/);
    });
  });

  describe("getBalanceSummary", () => {
    test("projects every matching stream at the given time and sums per token", async () => {
      qb.getMany.mockResolvedValue([
        makeStream({ id: "a", withdrawnAmount: "100" }),
        makeStream({ id: "b", status: StreamStatus.CANCELLED, canceledAt: "1200" }),
        makeStream({
          id: "c",
          token: "XLM",
          depositedAmount: "10",
          stopTime: "1200",
          withdrawnAmount: "10",
          status: StreamStatus.COMPLETED,
        }),
      ]);

      const summary = await repo.getBalanceSummary({ sender: "GSENDER" }, "1500");

      expect(qb.andWhere).toHaveBeenCalledWith(`"stream"."sender" = :sender`, {
        sender: "GSENDER",
      });
      expect(summary).toEqual([
        {
          token: "USDC",
          streamCount: 2,
          totalAmount: "2000",
          streamedToDate: "700",
          withdrawn: "100",
          withdrawable: "600",
          unstreamed: "1300",
          locked: "1100",
        },
        {
          token: "XLM",
          streamCount: 1,
          totalAmount: "10",
          streamedToDate: "10",
          withdrawn: "10",
          withdrawable: "0",
          unstreamed: "0",
          locked: "0",
        },
      ]);
    });

    test("validates the timestamp before querying", async () => {
      await expect(repo.getBalanceSummary({}, "1.5")).rejects.toThrow(/at must be/);
      expect(qb.getMany).not.toHaveBeenCalled();
    });
  });

  describe("getStreamProjection", () => {
    test("returns null for an unknown stream", async () => {
      expect(await repo.getStreamProjection("missing", "1500")).toBeNull();
      expect(ormRepo.findOne).toHaveBeenCalledWith({ where: { id: "missing" } });
    });

    test("projects a stored stream", async () => {
      ormRepo.findOne.mockResolvedValue(makeStream({ cliffTime: "1500" }));
      expect(await repo.getStreamProjection("s1", "1499")).toMatchObject({
        streamedToDate: "0",
      });
      expect(await repo.getStreamProjection("s1", "1600")).toMatchObject({
        streamedToDate: "600",
        withdrawable: "600",
      });
    });

    test("projectBalance works on an already loaded entity", () => {
      expect(repo.projectBalance(makeStream(), "2000").streamedToDate).toBe("1000");
    });
  });

  describe("writes", () => {
    test("createStream stores the cliff time, or null when absent", async () => {
      const input = {
        id: "s1",
        contractId: "CSTREAM",
        sender: "GA",
        recipient: "GB",
        token: "USDC",
        depositedAmount: "1000",
        startTime: "1000",
        stopTime: "2000",
        ledger: 100,
        ledgerClosedAt: "2024-06-01T00:00:00Z",
      };

      await repo.createStream({ ...input, cliffTime: "1500" });
      expect(qb.values).toHaveBeenLastCalledWith(expect.objectContaining({ cliffTime: "1500" }));

      await repo.createStream(input);
      expect(qb.values).toHaveBeenLastCalledWith(expect.objectContaining({ cliffTime: null }));
    });

    test("recordCancel stores the cancelled status and ledger on the stream", async () => {
      await repo.recordCancel({
        streamId: "s1",
        cancelledBy: "GA",
        senderBalance: "900",
        recipientBalance: "100",
        transactionHash: "tx",
        ledger: 140,
        ledgerClosedAt: "2024-06-01T00:00:00Z",
      });

      expect(qb.set).toHaveBeenCalledWith({
        status: StreamStatus.CANCELLED,
        ledger: 140,
        ledgerClosedAt: "2024-06-01T00:00:00Z",
      });
      expect(qb.where).toHaveBeenCalledWith("id = :id", { id: "s1" });
    });
  });
});
