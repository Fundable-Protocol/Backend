import type { DataSource, EntityManager, Repository } from "typeorm";
import type { EventIdentity } from "../handlers/transactional.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

export class EventRepository {
  /** Claim and process an event atomically, rolling back the claim on failure. */
  async processOnce(
    identity: EventIdentity,
    work: (manager: EntityManager) => Promise<void>,
  ): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const events = new EventRepository(manager);
      const claimed = await events.claimEvent(
        identity.contractId,
        identity.ledgerNumber,
        identity.txHash,
        identity.eventIndex,
      );
      if (!claimed) return false;
      await work(manager);
      return true;
    });
  }

  /** Atomically claim an event inside the caller's transaction. */
  async claimEvent(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
  ): Promise<boolean> {
    const result = await this.repo
      .createQueryBuilder()
      .insert()
      .into(IndexedEvent)
      .values({ contractId, ledgerNumber, txHash, eventIndex })
      .orIgnore()
      .returning("id")
      .execute();
    return Array.isArray(result.raw) && result.raw.length > 0;
  }

  private repo: Repository<IndexedEvent>;

  constructor(private dataSource: DataSource | EntityManager) {
    this.repo = this.dataSource.getRepository(IndexedEvent);
  }

  /**
   * Checks if an event has already been processed based on its deterministic identity.
   */
  async isEventProcessed(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
  ): Promise<boolean> {
    const count = await this.repo.count({
      where: {
        contractId,
        ledgerNumber,
        txHash,
        eventIndex,
      },
    });
    return count > 0;
  }

  /**
   * Records an event as processed safely handling duplicates without throwing.
   */
  async recordEventProcessed(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
  ): Promise<boolean> {
    try {
      await this.repo
        .createQueryBuilder()
        .insert()
        .into(IndexedEvent)
        .values({
          contractId,
          ledgerNumber,
          txHash,
          eventIndex,
        })
        .orIgnore("uq_indexed_event_identity") // Safe duplicate insert
        .execute();
      return true;
    } catch (err) {
      // If the driver doesn't support orIgnore, fallback to simple insert and catch unique violation.
      if (err instanceof Error && err.message.includes("unique constraint")) {
        return false;
      }
      throw err;
    }
  }
}
