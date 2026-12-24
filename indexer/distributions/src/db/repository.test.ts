import { DataSource, SelectQueryBuilder } from "typeorm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimAction } from "./entity/ClaimAction.js";
import { DistributionBatch } from "./entity/DistributionBatch.js";
import { DistributionRepository } from "./repository.js";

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

describe("DistributionRepository", () => {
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

  it("inserts a batch ignoring conflicts", async () => {
    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.createBatch({
      distributionId: "dist-1",
      contractId: "CDIST",
      distributor: "GCREATOR",
      token: "USDC",
      totalAmount: "1000",
      recipientCount: 10,
      ledgerNumber: 42,
      txHash: "txabc",
    });

    expect(createQb.orIgnore).toHaveBeenCalled();
    expect(createQb.values).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "dist-1",
        uniqueRef: "dist-1",
        claimedAmount: "0",
        recipientCount: 10,
      }),
    );
    expect(createQb.execute).toHaveBeenCalled();
  });

  it("records a claim and increments the batch when a row is inserted", async () => {
    const insertQb = makeQueryBuilder({ identifiers: [{ id: "claim-uuid" }] });
    const updateQb = makeQueryBuilder({ affected: 1 });
    const manager = {
      createQueryBuilder: vi.fn().mockReturnValueOnce(insertQb).mockReturnValueOnce(updateQb),
    };
    mockDataSource.transaction = vi.fn(async (cb: (m: unknown) => Promise<void>) => cb(manager));

    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.recordClaim({
      distributionId: "dist-1",
      claimant: "GCLAIMANT",
      amount: "500",
      txHash: "txclaim",
      ledgerNumber: 42,
      eventIndex: 3,
      eventTimestamp: "2024-06-15T00:00:00Z",
    });

    expect(insertQb.orIgnore).toHaveBeenCalled();
    expect(updateQb.update).toHaveBeenCalled();
    expect(updateQb.setParameter).toHaveBeenCalledWith("claimAmount", "500");
    expect(updateQb.execute).toHaveBeenCalled();
  });

  it("does not increment the batch when the claim was a duplicate", async () => {
    const insertQb = makeQueryBuilder({ identifiers: [] });
    const updateQb = makeQueryBuilder({ affected: 1 });
    const manager = {
      createQueryBuilder: vi.fn().mockReturnValueOnce(insertQb).mockReturnValueOnce(updateQb),
    };
    mockDataSource.transaction = vi.fn(async (cb: (m: unknown) => Promise<void>) => cb(manager));

    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.recordClaim({
      distributionId: "dist-1",
      claimant: "GCLAIMANT",
      amount: "500",
      txHash: "txclaim",
      ledgerNumber: 42,
      eventIndex: 3,
      eventTimestamp: "2024-06-15T00:00:00Z",
    });

    expect(insertQb.execute).toHaveBeenCalled();
    expect(updateQb.update).not.toHaveBeenCalled();
  });

  it("applies a paused status with pausedAt and statusLedger", async () => {
    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.setStatus({
      distributionId: "dist-1",
      // biome-ignore lint/suspicious/noExplicitAny: enum imported indirectly
      status: "PAUSED" as any,
      ledgerNumber: 50,
      changedAt: "2024-06-15T00:00:00Z",
    });

    expect(createQb.set).toHaveBeenCalledWith({
      status: "PAUSED",
      pausedAt: "2024-06-15T00:00:00Z",
      statusLedger: 50,
    });
    expect(createQb.execute).toHaveBeenCalled();
  });

  it("applies a resumed status with resumedAt and statusLedger", async () => {
    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.setStatus({
      distributionId: "dist-1",
      // biome-ignore lint/suspicious/noExplicitAny: enum imported indirectly
      status: "ACTIVE" as any,
      ledgerNumber: 51,
      changedAt: "2024-06-15T01:00:00Z",
    });

    expect(createQb.set).toHaveBeenCalledWith({
      status: "ACTIVE",
      resumedAt: "2024-06-15T01:00:00Z",
      statusLedger: 51,
    });
    expect(createQb.execute).toHaveBeenCalled();
  });

  it("guards status updates against stale ledgers", async () => {
    const repo = new DistributionRepository(mockDataSource as unknown as DataSource);
    await repo.setStatus({
      distributionId: "dist-1",
      // biome-ignore lint/suspicious/noExplicitAny: enum imported indirectly
      status: "PAUSED" as any,
      ledgerNumber: 50,
      changedAt: "2024-06-15T00:00:00Z",
    });

    const [clause, params] = createQb.where.mock.calls[0];
    expect(clause).toContain('"statusLedger" IS NULL OR "statusLedger" <= :ledgerNumber');
    expect(params).toEqual({ distributionId: "dist-1", ledgerNumber: 50 });
  });
});

describe("DistributionRepository queries", () => {
  function setup() {
    const qb = {
      andWhere: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      setParameters: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([]),
      getRawOne: vi.fn().mockResolvedValue(undefined),
    };
    const dataSource = {
      getRepository: vi.fn(() => ({ createQueryBuilder: vi.fn(() => qb) })),
    };
    return { qb, repo: new DistributionRepository(dataSource as unknown as DataSource) };
  }

  it("filters and sorts batches with a stable cursor", async () => {
    const { qb, repo } = setup();
    qb.getMany.mockResolvedValue([{ id: "b" }, { id: "a" }, { id: "z" }]);
    const page = await repo.listBatches({
      creator: "creator",
      token: "token",
      paused: true,
      cursor: "previous",
      sortBy: "ledger",
      direction: "ASC",
      limit: 2,
    });
    expect(page).toEqual({ items: [{ id: "b" }, { id: "a" }], nextCursor: "a" });
    expect(qb.andWhere).toHaveBeenCalledWith('batch."distributor" = :creator', {
      creator: "creator",
    });
    expect(qb.andWhere).toHaveBeenCalledWith('batch."token" = :token', { token: "token" });
    expect(qb.andWhere).toHaveBeenCalledWith('batch."status" = :pausedStatus', {
      pausedStatus: "PAUSED",
    });
    expect(qb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('(batch."ledgerNumber", batch."id") >'),
      { cursor: "previous" },
    );
    expect(qb.orderBy).toHaveBeenCalledWith('batch."ledgerNumber"', "ASC");
    expect(qb.addOrderBy).toHaveBeenCalledWith('batch."id"', "ASC");
    expect(qb.limit).toHaveBeenCalledWith(3);
  });

  it("clamps pagination and handles the last page", async () => {
    const { qb, repo } = setup();
    expect(await repo.listBatches({ limit: 999, offset: -5 })).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(qb.limit).toHaveBeenCalledWith(101);
    expect(qb.offset).toHaveBeenCalledWith(0);
    expect(qb.orderBy).toHaveBeenCalledWith('batch."createdAt"', "DESC");
    await repo.listBatches({ limit: 0, offset: 2.9 });
    expect(qb.limit).toHaveBeenLastCalledWith(2);
    expect(qb.offset).toHaveBeenLastCalledWith(2);
    await repo.listBatches({ limit: Number.NaN, offset: Number.POSITIVE_INFINITY });
    expect(qb.limit).toHaveBeenLastCalledWith(21);
    expect(qb.offset).toHaveBeenLastCalledWith(0);
    await expect(repo.listBatches({ cursor: "id", offset: 1 })).rejects.toThrow();
  });

  it("returns exact aggregate strings and applies filters", async () => {
    const { qb, repo } = setup();
    const summary = {
      totalDistributedAmount: "900719925474099312345",
      totalClaimedAmount: "9007199254740993",
      activeBatchCount: "2",
      pausedBatchCount: "1",
    };
    qb.getRawOne.mockResolvedValue(summary);
    expect(await repo.getSummary({ token: "token" })).toEqual(summary);
    expect(qb.select).toHaveBeenCalledWith(
      expect.stringContaining('SUM(batch."totalAmount")'),
      "totalDistributedAmount",
    );
    expect(qb.addSelect).toHaveBeenCalledWith(
      expect.stringContaining('SUM(batch."claimedAmount")'),
      "totalClaimedAmount",
    );
    expect(qb.andWhere).toHaveBeenCalledWith('batch."token" = :token', { token: "token" });
  });

  it("returns zero totals for an empty result", async () => {
    const { repo } = setup();
    expect(await repo.getSummary()).toEqual({
      totalDistributedAmount: "0",
      totalClaimedAmount: "0",
      activeBatchCount: "0",
      pausedBatchCount: "0",
    });
  });
});

it("generates PostgreSQL queries for cursor pagination and exact aggregates", async () => {
  class MetadataDataSource extends DataSource {
    async prepare() {
      await this.buildMetadatas();
    }
  }
  const source = new MetadataDataSource({
    type: "postgres",
    entities: [DistributionBatch, ClaimAction],
  });
  await source.prepare();
  const many = vi.spyOn(SelectQueryBuilder.prototype, "getMany").mockResolvedValue([]);
  const raw = vi.spyOn(SelectQueryBuilder.prototype, "getRawOne").mockResolvedValue(undefined);
  try {
    const repo = new DistributionRepository(source);
    await repo.listBatches({ creator: "creator", cursor: "previous", sortBy: "ledger" });
    const [listSql, listParams] = (
      many.mock.contexts[0] as SelectQueryBuilder<DistributionBatch>
    ).getQueryAndParameters();
    expect(listSql).toContain('ORDER BY batch."ledgerNumber" DESC, batch."id" DESC');
    expect(listSql).toContain('(batch."ledgerNumber", batch."id") <');
    expect(listParams).toEqual(["creator", "previous"]);
    await repo.getSummary({ token: "token" });
    const [summarySql, summaryParams] = (
      raw.mock.contexts[0] as SelectQueryBuilder<DistributionBatch>
    ).getQueryAndParameters();
    expect(summarySql).toContain('SUM(batch."totalAmount")');
    expect(summarySql).toContain('SUM(batch."claimedAmount")');
    expect(summaryParams).toEqual(["ACTIVE", "PAUSED", "token"]);
  } finally {
    many.mockRestore();
    raw.mockRestore();
  }
});
