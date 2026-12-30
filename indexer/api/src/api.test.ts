import type { ApolloServer } from "@apollo/server";
import type { DataSource } from "typeorm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  ClaimAction,
  DistributionBatch,
  DistributionStatus,
} from "@fundable-indexer/distributions";
import { CancelAction, Stream, WithdrawalAction } from "@fundable-indexer/streams";

import { encodeCursor } from "./pagination.js";
import { composeDomainSchemas, createSchema } from "./schema.js";
import { type ApiContext, createApolloServer } from "./server.js";

interface RecordedQuery {
  conditions: { sql: string; params?: Record<string, unknown> }[];
  orderBy?: { column: string; direction: string };
  skip?: number;
  take?: number;
}

// biome-ignore lint/suspicious/noExplicitAny: test entity rows
type Row = Record<string, any>;

function createFakeQueryBuilder(rows: Row[], totalCount: number, record: RecordedQuery) {
  const qb = {
    andWhere(sql: string, params?: Record<string, unknown>) {
      record.conditions.push(params ? { sql, params } : { sql });
      return qb;
    },
    orderBy(column: string, direction: string) {
      record.orderBy = { column, direction };
      return qb;
    },
    skip(value: number) {
      record.skip = value;
      return qb;
    },
    take(value: number) {
      record.take = value;
      return qb;
    },
    async getManyAndCount(): Promise<[Row[], number]> {
      const take = record.take ?? rows.length;
      return [rows.slice(0, take), totalCount];
    },
  };
  return qb;
}

interface FakeOptions {
  streams?: Row[];
  streamCount?: number;
  stream?: Row | null;
  withdrawals?: Row[];
  cancelAction?: Row | null;
  batches?: Row[];
  batchCount?: number;
  batch?: Row | null;
  claims?: Row[];
  claimCount?: number;
  claim?: Row | null;
}

function createFakeDataSource(options: FakeOptions) {
  const allRecords: { entity: unknown; record: RecordedQuery }[] = [];

  const buildRepo = (
    entity: unknown,
    rows: Row[],
    totalCount: number,
    singleRow: Row | null | undefined,
    findRows: Row[],
  ) => ({
    createQueryBuilder() {
      const record: RecordedQuery = { conditions: [] };
      allRecords.push({ entity, record });
      return createFakeQueryBuilder(rows, totalCount, record);
    },
    findOne: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
      const candidate = singleRow ?? null;
      if (!candidate) {
        return null;
      }
      if (where) {
        for (const [key, value] of Object.entries(where)) {
          if (candidate[key] !== value) {
            return null;
          }
        }
      }
      return candidate;
    }),
    find: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
      if (!where) {
        return findRows;
      }
      return findRows.filter((row) =>
        Object.entries(where).every(([key, value]) => row[key] === value),
      );
    }),
  });

  const repoByEntity = new Map<unknown, ReturnType<typeof buildRepo>>([
    [
      Stream,
      buildRepo(
        Stream,
        options.streams ?? [],
        options.streamCount ?? options.streams?.length ?? 0,
        options.stream,
        [],
      ),
    ],
    [
      DistributionBatch,
      buildRepo(
        DistributionBatch,
        options.batches ?? [],
        options.batchCount ?? options.batches?.length ?? 0,
        options.batch,
        [],
      ),
    ],
    [
      ClaimAction,
      buildRepo(
        ClaimAction,
        options.claims ?? [],
        options.claimCount ?? options.claims?.length ?? 0,
        options.claim,
        [],
      ),
    ],
    [WithdrawalAction, buildRepo(WithdrawalAction, [], 0, null, options.withdrawals ?? [])],
    [CancelAction, buildRepo(CancelAction, [], 0, options.cancelAction, [])],
  ]);

  const dataSource = {
    getRepository(entity: unknown) {
      const repo = repoByEntity.get(entity);
      if (!repo) {
        throw new Error("Unexpected entity repository request");
      }
      return repo;
    },
  } as unknown as DataSource;

  const queriesFor = (entity: unknown) =>
    allRecords.filter((entry) => entry.entity === entity).map((entry) => entry.record);

  return {
    dataSource,
    queryFor: (entity: unknown) => queriesFor(entity).at(-1),
    queriesFor,
  };
}

function streamRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "stream-1",
    contractId: "CSTREAM",
    sender: "GSENDER",
    recipient: "GRECIPIENT",
    token: "GTOKEN",
    depositedAmount: "1000",
    withdrawnAmount: "250",
    startTime: "100",
    stopTime: "200",
    status: "ACTIVE",
    ledger: 200,
    ledgerClosedAt: "2026-01-01T00:00:00.000Z",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    ...overrides,
  };
}

function batchRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "batch-1",
    contractId: "GCONTRACT",
    distributor: "GDISTRIBUTOR",
    token: "GTOKEN",
    totalAmount: "5000",
    claimedAmount: "500",
    recipientCount: 10,
    status: DistributionStatus.PAUSED,
    pausedAt: "2026-01-03T00:00:00.000Z",
    resumedAt: null,
    uniqueRef: "batch-1",
    ledgerNumber: 42,
    txHash: "tx-batch",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    ...overrides,
  };
}

function claimRow(overrides: Partial<Row> = {}): Row {
  return {
    id: "claim-1",
    batchId: "batch-1",
    claimant: "GCLAIMANT",
    amount: "100",
    txHash: "tx-claim",
    ledgerNumber: 43,
    eventTimestamp: "2026-01-04T00:00:00.000Z",
    createdAt: new Date("2026-01-04T00:00:00.000Z"),
    ...overrides,
  };
}

describe("indexer GraphQL API", () => {
  let server: ApolloServer<ApiContext>;

  beforeEach(() => {
    server = createApolloServer(createFakeDataSource({}).dataSource);
  });

  test("composes domain schemas into a single Query type", () => {
    const fake = createFakeDataSource({});
    const schema = createSchema(fake.dataSource);
    const queryFields = Object.keys(schema.getQueryType()?.getFields() ?? {});

    expect(queryFields).toEqual(
      expect.arrayContaining([
        "stream",
        "streams",
        "distributionBatch",
        "distributionBatches",
        "claims",
      ]),
    );
    expect(composeDomainSchemas().definitions.length).toBeGreaterThan(0);
  });

  test("returns filtered, sorted, paginated streams", async () => {
    const fake = createFakeDataSource({
      streams: [
        streamRow({ id: "stream-1" }),
        streamRow({ id: "stream-2", status: "CANCELLED" }),
        streamRow({ id: "stream-3" }),
      ],
    });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query Streams($filter: StreamFilterInput, $pagination: PaginationInput, $sort: StreamSortInput) {
            streams(filter: $filter, pagination: $pagination, sort: $sort) {
              nodes {
                id
                contractId
                sender
                recipient
                status
                depositedAmount
                withdrawnAmount
                createdAt
              }
              pageInfo {
                hasNextPage
                endCursor
              }
              totalCount
            }
          }
        `,
        variables: {
          filter: { sender: "GSENDER", status: "ACTIVE" },
          pagination: { first: 2 },
          sort: { field: "START_TIME", direction: "DESC" },
        },
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: {
        data?: {
          streams: {
            nodes: Row[];
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            totalCount: number;
          };
        };
        errors?: unknown[];
      };
    };

    expect(body.singleResult.errors).toBeUndefined();
    const result = body.singleResult.data?.streams;
    expect(result?.totalCount).toBe(3);
    expect(result?.nodes).toHaveLength(2);
    expect(result?.nodes[0]).toMatchObject({
      id: "stream-1",
      contractId: "CSTREAM",
      status: "ACTIVE",
      depositedAmount: "1000",
      withdrawnAmount: "250",
    });
    expect(result?.pageInfo.hasNextPage).toBe(true);
    expect(result?.pageInfo.endCursor).toBe(encodeCursor(2));

    const record = fake.queryFor(Stream);
    expect(record?.conditions).toEqual(
      expect.arrayContaining([
        { sql: "stream.sender = :sender", params: { sender: "GSENDER" } },
        { sql: "stream.status = :status", params: { status: "ACTIVE" } },
      ]),
    );
    expect(record?.orderBy).toEqual({
      column: "stream.startTime",
      direction: "DESC",
    });
    expect(record?.skip).toBe(0);
    expect(record?.take).toBe(3);
  });

  test("uses cursor offset when the after argument is provided", async () => {
    const fake = createFakeDataSource({
      streams: [streamRow({ id: "stream-3" })],
      streamCount: 3,
    });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query Streams($pagination: PaginationInput) {
            streams(pagination: $pagination) {
              nodes { id }
              totalCount
            }
          }
        `,
        variables: { pagination: { first: 1, after: encodeCursor(2) } },
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: {
        data?: { streams: { nodes: Row[]; totalCount: number } };
        errors?: unknown[];
      };
    };
    expect(body.singleResult.errors).toBeUndefined();
    expect(fake.queryFor(Stream)?.skip).toBe(2);
    expect(fake.queryFor(Stream)?.take).toBe(2);
    expect(body.singleResult.data?.streams.nodes[0]?.id).toBe("stream-3");
  });

  test("rejects malformed pagination cursors", async () => {
    const fake = createFakeDataSource({ streams: [] });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `query { streams(pagination: { after: "not-a-cursor!" }) { totalCount } }`,
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: { errors?: { message: string }[] };
    };
    expect(body.singleResult.errors?.[0]?.message).toBe("Invalid pagination cursor");
  });

  test("resolves a single stream with related actions", async () => {
    const fake = createFakeDataSource({
      stream: streamRow({ status: "CANCELLED" }),
      withdrawals: [
        {
          id: "withdrawal-1",
          streamId: "stream-1",
          recipient: "GRECIPIENT",
          amount: "250",
          ledger: 201,
          ledgerClosedAt: "2026-01-02T00:00:00.000Z",
          transactionHash: "tx-withdraw",
          createdAt: new Date("2026-01-02T00:00:00.000Z"),
        },
      ],
      cancelAction: {
        id: "cancel-1",
        streamId: "stream-1",
        cancelledBy: "GSENDER",
        senderBalance: "750",
        recipientBalance: "250",
        ledger: 202,
        ledgerClosedAt: "2026-01-03T00:00:00.000Z",
        transactionHash: "tx-cancel",
        createdAt: new Date("2026-01-03T00:00:00.000Z"),
      },
    });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query Stream($id: ID!) {
            stream(id: $id) {
              id
              status
              withdrawals { id transactionHash amount }
              cancelAction { id cancelledBy transactionHash }
            }
          }
        `,
        variables: { id: "stream-1" },
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: { data?: { stream: Row }; errors?: unknown[] };
    };
    expect(body.singleResult.errors).toBeUndefined();
    expect(body.singleResult.data?.stream).toMatchObject({
      id: "stream-1",
      status: "CANCELLED",
      withdrawals: [{ id: "withdrawal-1", transactionHash: "tx-withdraw", amount: "250" }],
      cancelAction: {
        id: "cancel-1",
        cancelledBy: "GSENDER",
        transactionHash: "tx-cancel",
      },
    });
  });

  test("returns distribution batches with filtered claims and sorting", async () => {
    const fake = createFakeDataSource({
      batches: [batchRow({ id: "batch-1" }), batchRow({ id: "batch-2" })],
      claims: [claimRow({ id: "claim-1" }), claimRow({ id: "claim-2", claimant: "GOTHER" })],
      claimCount: 2,
    });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query Batches {
            distributionBatches(
              filter: { status: PAUSED }
              pagination: { first: 1 }
              sort: { field: TOTAL_AMOUNT, direction: ASC }
            ) {
              nodes {
                id
                status
                totalAmount
                claimedAmount
                pausedAt
                claims(pagination: { first: 1 }, sort: { field: AMOUNT, direction: DESC }) {
                  nodes { id batchId claimant amount }
                  pageInfo { hasNextPage endCursor }
                  totalCount
                }
              }
              totalCount
            }
          }
        `,
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: {
        data?: {
          distributionBatches: {
            nodes: Row[];
            totalCount: number;
          };
        };
        errors?: unknown[];
      };
    };
    expect(body.singleResult.errors).toBeUndefined();
    const connection = body.singleResult.data?.distributionBatches;
    expect(connection?.totalCount).toBe(2);
    expect(connection?.nodes).toHaveLength(1);
    expect(connection?.nodes[0]).toMatchObject({
      id: "batch-1",
      status: "PAUSED",
      totalAmount: "5000",
      claimedAmount: "500",
      claims: {
        nodes: [
          {
            id: "claim-1",
            batchId: "batch-1",
            claimant: "GCLAIMANT",
            amount: "100",
          },
        ],
        totalCount: 2,
        pageInfo: { hasNextPage: true, endCursor: encodeCursor(1) },
      },
    });

    expect(fake.queryFor(DistributionBatch)?.conditions).toEqual([
      {
        sql: "distributionBatch.status = :status",
        params: { status: "PAUSED" },
      },
    ]);
    expect(fake.queryFor(DistributionBatch)?.orderBy).toEqual({
      column: "distributionBatch.totalAmount",
      direction: "ASC",
    });
    expect(fake.queryFor(ClaimAction)?.conditions).toEqual([
      { sql: "claim.batchId = :batchId", params: { batchId: "batch-1" } },
    ]);
    expect(fake.queryFor(ClaimAction)?.orderBy).toEqual({
      column: "claim.amount",
      direction: "DESC",
    });
  });

  test("returns claims by claimant", async () => {
    const fake = createFakeDataSource({
      claims: [claimRow({ id: "claim-9", claimant: "GCLAIMANT" })],
      claimCount: 1,
    });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query Claims {
            claimsByClaimant(claimant: "GCLAIMANT") {
              nodes { id claimant amount }
              totalCount
            }
          }
        `,
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: {
        data?: { claimsByClaimant: { nodes: Row[]; totalCount: number } };
        errors?: unknown[];
      };
    };
    expect(body.singleResult.errors).toBeUndefined();
    expect(body.singleResult.data?.claimsByClaimant.nodes[0]).toMatchObject({
      id: "claim-9",
      claimant: "GCLAIMANT",
      amount: "100",
    });
    expect(fake.queryFor(ClaimAction)?.conditions).toEqual([
      { sql: "claim.claimant = :claimant", params: { claimant: "GCLAIMANT" } },
    ]);
  });

  test("has convenience sender and recipient stream queries", async () => {
    const fake = createFakeDataSource({ streams: [streamRow()] });
    const activeServer = createApolloServer(fake.dataSource);

    const response = await activeServer.executeOperation(
      {
        query: `
          query {
            streamsBySender(sender: "GSENDER") { totalCount }
            streamsByRecipient(recipient: "GRECIPIENT") { totalCount }
          }
        `,
      },
      { contextValue: { dataSource: fake.dataSource } },
    );

    const body = response.body as unknown as {
      singleResult: { errors?: unknown[] };
    };
    expect(body.singleResult.errors).toBeUndefined();
    expect(fake.queriesFor(Stream).length).toBeGreaterThan(0);
  });
});
