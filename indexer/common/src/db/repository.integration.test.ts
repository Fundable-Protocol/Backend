import "reflect-metadata";
import { randomUUID } from "node:crypto";

import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IndexedEvent } from "./entity/IndexedEvent.js";
import { EventRepository } from "./repository.js";

const url = process.env.INDEXER_TEST_DATABASE_URL;

describe.runIf(Boolean(url))("EventRepository PostgreSQL integration", () => {
  const schema = `backfill_test_${randomUUID().replaceAll("-", "")}`;
  let source: DataSource;
  let created = false;

  beforeAll(async () => {
    if (!url) throw new Error("INDEXER_TEST_DATABASE_URL is required");

    source = new DataSource({
      type: "postgres",
      url,
      schema,
    if (!databaseUrl) throw new Error("INDEXER_DATABASE_URL is required");
    dataSource = new DataSource({
      type: "postgres",
      url: databaseUrl as string,
      url: databaseUrl ?? "",
      entities: [IndexedEvent],
      synchronize: false,
      installExtensions: false,
    });

    await source.initialize();
    await source.query(`CREATE SCHEMA "${schema}"`);
    created = true;

    await source.query(`CREATE TABLE "${schema}".indexed_event (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "contractId" varchar NOT NULL,
      "ledgerNumber" integer NOT NULL,
      "txHash" varchar NOT NULL,
      "eventIndex" integer NOT NULL,
      "processedAt" timestamp NOT NULL DEFAULT now(),
      UNIQUE ("contractId", "ledgerNumber", "txHash", "eventIndex")
    )`);

    await source.query(
      `CREATE TABLE "${schema}".counter (name text PRIMARY KEY, value integer NOT NULL)`,
    );

    await source.query(
      `INSERT INTO "${schema}".counter VALUES ('overlap', 0), ('retry', 0)`,
    );
  }, 30000);

  afterAll(async () => {
    try {
      if (created) {
        await source.query(`DROP SCHEMA "${schema}" CASCADE`);
      }
    } finally {
      if (source?.isInitialized) {
        await source.destroy();
      }
    }
  }, 30000);

  it("commits one write when concurrent processors claim the same event", async () => {
    const repo = new EventRepository(source);
    const identity = {
      contractId: "C1",
      ledgerNumber: 10,
      txHash: "tx1",
      eventIndex: 1,
    };

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        repo.processOnce(identity, async (manager) => {
          await manager.query(
            `UPDATE "${schema}".counter SET value = value + 1 WHERE name = 'overlap'`,
          );
        }),
      ),
    );

    expect(results.filter(Boolean)).toHaveLength(1);

    const rows = await source.query(
      `SELECT value FROM "${schema}".counter WHERE name = 'overlap'`,
    );

    expect(rows[0].value).toBe(1);
  }, 30000);

  it("rolls back a failed write and allows a later retry", async () => {
    const repo = new EventRepository(source);
    const identity = {
      contractId: "C1",
      ledgerNumber: 10,
      txHash: "tx2",
      eventIndex: 2,
    };

    await expect(
      repo.processOnce(identity, async (manager) => {
        await manager.query(
          `UPDATE "${schema}".counter SET value = value + 1 WHERE name = 'retry'`,
        );
        throw new Error("failed");
      }),
    ).rejects.toThrow("failed");

    expect(
      await repo.processOnce(identity, async (manager) => {
        await manager.query(
          `UPDATE "${schema}".counter SET value = value + 1 WHERE name = 'retry'`,
        );
      }),
    ).toBe(true);

    const rows = await source.query(
      `SELECT value FROM "${schema}".counter WHERE name = 'retry'`,
    );

    expect(rows[0].value).toBe(1);
  }, 30000);

  it("allows distinct event identities to be recorded independently", async () => {
    const repo = new EventRepository(source);

    await repo.recordEventProcessed("contract-a", 100, "tx-a", 0);
    await repo.recordEventProcessed("contract-a", 100, "tx-a", 1);

    const count = await source.getRepository(IndexedEvent).count({
      where: {2
        contractId: "contract-a",
        ledgerNumber: 100,
        txHash: "tx-a",
      },
    });

    expect(count).toBe(2);
  }, 30000);
});