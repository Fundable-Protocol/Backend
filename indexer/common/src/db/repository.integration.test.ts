import { DataSource } from "typeorm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IndexedEvent } from "./entity/IndexedEvent.js";
import { EventRepository } from "./repository.js";

const enabled = process.env.RUN_POSTGRES_INTEGRATION_TESTS === "true";
const databaseUrl = process.env.INDEXER_DATABASE_URL;

describe.skipIf(!enabled || !databaseUrl)("EventRepository (PostgreSQL integration)", () => {
  let dataSource: DataSource;
  let eventRepository: EventRepository;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("INDEXER_DATABASE_URL is required");
    dataSource = new DataSource({
      type: "postgres",
      url: databaseUrl as string,
      url: databaseUrl ?? "",
      entities: [IndexedEvent],
      synchronize: true,
      dropSchema: true,
      logging: false,
    });
    await dataSource.initialize();
    eventRepository = new EventRepository(dataSource);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it("persists only one row when concurrent workers record the same event", async () => {
    const identity = {
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      ledgerNumber: 987654,
      txHash: "integration-tx-duplicate",
      eventIndex: 3,
    };

    await Promise.all(
      Array.from({ length: 20 }, () =>
        eventRepository.recordEventProcessed(
          identity.contractId,
          identity.ledgerNumber,
          identity.txHash,
          identity.eventIndex,
        ),
      ),
    );

    const count = await dataSource.getRepository(IndexedEvent).count({
      where: identity,
    });

    expect(count).toBe(1);
    expect(
      await eventRepository.isEventProcessed(
        identity.contractId,
        identity.ledgerNumber,
        identity.txHash,
        identity.eventIndex,
      ),
    ).toBe(true);
  });

  it("allows distinct event identities to be recorded independently", async () => {
    await eventRepository.recordEventProcessed("contract-a", 100, "tx-a", 0);
    await eventRepository.recordEventProcessed("contract-a", 100, "tx-a", 1);

    const count = await dataSource.getRepository(IndexedEvent).count({
      where: { contractId: "contract-a", ledgerNumber: 100, txHash: "tx-a" },
    });

    expect(count).toBe(2);
  });
});
