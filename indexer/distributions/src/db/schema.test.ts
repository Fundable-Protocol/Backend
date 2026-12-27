import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type DataSource,
  MigrationExecutor,
  type QueryRunner,
  getMetadataArgsStorage,
} from "typeorm";
import { describe, expect, test, vi } from "vitest";

import {
  buildDistributionsDataSourceOptions,
  createDistributionsDataSource,
  distributionsDataSource,
} from "./data-source.js";
import { ClaimAction } from "./entity/ClaimAction.js";
import { DistributionBatch, DistributionStatus } from "./entity/DistributionBatch.js";
import { InitialDistributionsSchema1700000000001 } from "./migrations/00001_InitialDistributionsSchema.js";
import { DISTRIBUTION_BATCH_STATUSES, isDistributionBatchStatus } from "./status.js";

const legacyCommonSqlMigration = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../common/src/db/migrations/0002_create_distributions_schema.sql",
);

function extractCreatedTableNames(queries: string[]): string[] {
  const created: string[] = [];
  for (const sql of queries) {
    for (const match of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-zA-Z0-9_]+)"?/gi,
    )) {
      const name = match[1];
      if (name) {
        created.push(name);
      }
    }
  }
  return created;
}

async function loadDataSourceMetadata(dataSource: DataSource): Promise<void> {
  await (dataSource as unknown as { buildMetadatas(): Promise<void> }).buildMetadatas();
}

describe("distribution batch status", () => {
  test("includes pause/resume lifecycle values", () => {
    expect(DISTRIBUTION_BATCH_STATUSES).toContain("active");
    expect(DISTRIBUTION_BATCH_STATUSES).toContain("paused");
    expect(DISTRIBUTION_BATCH_STATUSES).toContain("completed");
    expect(DISTRIBUTION_BATCH_STATUSES).toContain("cancelled");
  });

  test("validates known status values", () => {
    expect(isDistributionBatchStatus("paused")).toBe(true);
    expect(isDistributionBatchStatus("unknown")).toBe(false);
  });
});

describe("DistributionBatch entity", () => {
  test("maps to distribution_batch table", () => {
    const table = getMetadataArgsStorage().tables.find(
      (entry) => entry.target === DistributionBatch,
    );
    expect(table?.name).toBe("distribution_batch");
  });

  test("stores token amounts as bigint columns", () => {
  test("stores token amounts as integer-safe bigint columns", () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (entry) => entry.target === DistributionBatch,
    );
    const totalAmount = columns.find((entry) => entry.propertyName === "totalAmount");
    const claimedAmount = columns.find((entry) => entry.propertyName === "claimedAmount");

    expect(totalAmount?.options.type).toBe("bigint");
    expect(claimedAmount?.options.type).toBe("bigint");
    expect(claimedAmount?.options.default).toBe("0");
  });

  test("tracks pause and resume lifecycle fields", () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (entry) => entry.target === DistributionBatch,
    );
    const pausedAt = columns.find((entry) => entry.propertyName === "pausedAt");
    const resumedAt = columns.find((entry) => entry.propertyName === "resumedAt");
    const statusLedger = columns.find((entry) => entry.propertyName === "statusLedger");
    const status = columns.find((entry) => entry.propertyName === "status");

    expect(pausedAt?.options.nullable).toBe(true);
    expect(resumedAt?.options.nullable).toBe(true);
    expect(status?.options.default).toBe("ACTIVE");
    expect(statusLedger?.options.nullable).toBe(true);
    expect(status?.options.type).toBe("enum");
    expect(status?.options.default).toBe(DistributionStatus.ACTIVE);
  });
});

describe("ClaimAction entity", () => {
  test("maps to distribution_claim_action table", () => {
    const table = getMetadataArgsStorage().tables.find((entry) => entry.target === ClaimAction);
    expect(table?.name).toBe("distribution_claim_action");
  });

  test("stores claim amount as bigint column", () => {
  test("stores claim amount as integer-safe bigint column", () => {
    const columns = getMetadataArgsStorage().columns.filter(
      (entry) => entry.target === ClaimAction,
    );
    const amount = columns.find((entry) => entry.propertyName === "amount");

    expect(amount?.options.type).toBe("bigint");
  });

  test("relates to DistributionBatch via batchId with cascade delete", () => {
    const relations = getMetadataArgsStorage().relations.filter(
      (entry) => entry.target === ClaimAction,
    );
    const joinColumns = getMetadataArgsStorage().joinColumns.filter(
      (entry) => entry.target === ClaimAction,
    );
    const batchRelation = relations.find((entry) => entry.propertyName === "batch");
    const batchJoinColumn = joinColumns.find((entry) => entry.propertyName === "batch");

    expect(batchRelation?.relationType).toBe("many-to-one");
    expect(batchRelation?.options.onDelete).toBe("CASCADE");
    expect(batchJoinColumn?.name).toBe("batchId");
  });

    expect(batchRelation?.relationType).toBe("many-to-one");
    expect(batchRelation?.propertyName).toBe("batch");
  test("enforces unique event identity across txHash, ledgerNumber, and eventIndex", () => {
    const uniques = getMetadataArgsStorage().uniques.filter(
      (entry) => entry.target === ClaimAction,
    );
    const identityUnique = uniques.find((entry) => entry.name === "uq_claim_event_identity");

    expect(identityUnique?.columns).toEqual(["txHash", "ledgerNumber", "eventIndex"]);
  });
});

describe("distributions TypeORM migration path", () => {
  test("removes the conflicting raw SQL migration from common", () => {
    expect(existsSync(legacyCommonSqlMigration)).toBe(false);
  });

  test("registers entities and migration on the distributions data source with synchronize disabled", () => {
    expect(distributionsDataSource.options.type).toBe("postgres");
    expect(distributionsDataSource.options.synchronize).toBe(false);
    expect(distributionsDataSource.options.entities).toEqual([DistributionBatch, ClaimAction]);
    expect(distributionsDataSource.options.migrations).toEqual([
      InitialDistributionsSchema1700000000001,
    ]);
  });

  test("builds TypeORM metadata and resolves a valid timestamped migration", async () => {
    const dataSource = createDistributionsDataSource({
      INDEXER_DATABASE_URL: "postgres://postgres:postgres@localhost:5432/fundable_indexer",
    });
    await loadDataSourceMetadata(dataSource);

    expect(dataSource.entityMetadatas.map((metadata) => metadata.tableName)).toEqual([
      "distribution_batch",
      "distribution_claim_action",
    ]);

    const executor = new MigrationExecutor(dataSource);
    const loaded = (
      executor as unknown as {
        getMigrations: () => Array<{ name: string; timestamp: number }>;
      }
    ).getMigrations();

    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.name).toBe("InitialDistributionsSchema1700000000001");
    expect(loaded[0]?.timestamp).toBe(1700000000001);
  });

  test("creates exactly distribution_batch and distribution_claim_action matching entity columns", async () => {
    const dataSource = createDistributionsDataSource({
      INDEXER_DATABASE_URL: "postgres://postgres:postgres@localhost:5432/fundable_indexer",
    });
    await loadDataSourceMetadata(dataSource);

    const executedQueries: string[] = [];
    const mockQueryRunner = {
      query: vi.fn(async (sql: string) => {
        executedQueries.push(sql);
      }),
    } as unknown as QueryRunner;

    const migration = new InitialDistributionsSchema1700000000001();
    await migration.up(mockQueryRunner);

    const createdTables = extractCreatedTableNames(executedQueries);
    const entityTableNames = dataSource.entityMetadatas.map((metadata) => metadata.tableName);

    expect(createdTables).toEqual(["distribution_batch", "distribution_claim_action"]);
    expect(createdTables).toEqual(entityTableNames);
    expect(createdTables).not.toContain("claim_action");
    expect(createdTables).not.toContain("schema_migrations");

    for (const metadata of dataSource.entityMetadatas) {
      const createTableSql = executedQueries.find((sql) =>
        sql.includes(`CREATE TABLE "${metadata.tableName}"`),
      );
      expect(createTableSql).toBeDefined();
      for (const column of metadata.columns) {
        expect(createTableSql).toContain(`"${column.databaseName}"`);
      }
    }

    const combinedSql = executedQueries.join("\n");
    expect(combinedSql).toContain('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    expect(combinedSql).toContain('CREATE TYPE "distribution_batch_status_enum"');
    expect(combinedSql).toContain('REFERENCES "distribution_batch"("id") ON DELETE CASCADE');
    expect(combinedSql).toContain('CONSTRAINT "uq_claim_event_identity"');
    expect(combinedSql).toContain('CONSTRAINT "uq_distribution_batch_unique_ref"');
    expect(combinedSql).not.toMatch(/double precision|real|float/i);
  });

  test("reverts distribution_claim_action, distribution_batch, and status enum in dependency order", async () => {
    const executedQueries: string[] = [];
    const mockQueryRunner = {
      query: vi.fn(async (sql: string) => {
        executedQueries.push(sql);
      }),
    } as unknown as QueryRunner;

    const migration = new InitialDistributionsSchema1700000000001();
    await migration.down(mockQueryRunner);

    expect(executedQueries).toEqual([
      'DROP TABLE IF EXISTS "distribution_claim_action"',
      'DROP TABLE IF EXISTS "distribution_batch"',
      'DROP TYPE IF EXISTS "distribution_batch_status_enum"',
    ]);
  });

  test("builds data source options from INDEXER_DATABASE_URL or INDEXER_DATABASE_* fallbacks", () => {
    const urlOptions = buildDistributionsDataSourceOptions({
      INDEXER_DATABASE_URL: "postgres://user:pass@db.example:5432/indexer",
    });
    expect(urlOptions).toMatchObject({
      type: "postgres",
      url: "postgres://user:pass@db.example:5432/indexer",
      synchronize: false,
    });

    const hostOptions = buildDistributionsDataSourceOptions({
      INDEXER_DATABASE_HOST: "127.0.0.1",
      INDEXER_DATABASE_PORT: "5433",
      INDEXER_DATABASE_USERNAME: "indexer_user",
      INDEXER_DATABASE_PASSWORD: "secret",
      INDEXER_DATABASE_NAME: "indexer_db",
      INDEXER_DATABASE_SSL: "true",
    });
    expect(hostOptions).toMatchObject({
      type: "postgres",
      host: "127.0.0.1",
      port: 5433,
      username: "indexer_user",
      password: "secret",
      database: "indexer_db",
      ssl: { rejectUnauthorized: false },
    });
  });
});
