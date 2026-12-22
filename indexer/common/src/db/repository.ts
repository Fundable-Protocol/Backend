import type { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";
import type { EventIdentity } from "../handlers/transactional.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

export class EventRepository {
  private repo: Repository<IndexedEvent>;

  constructor(private dataSource: DataSource | EntityManager) {
    this.repo = this.dataSource.getRepository(IndexedEvent);
  }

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

  /** Checks whether an event has already been processed. */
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
   * Records an event safely.
   * An optional QueryRunner allows participation in an existing transaction.
   */
  async recordEventProcessed(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
    options?: { queryRunner?: QueryRunner },
  ): Promise<boolean> {
    const qb = options?.queryRunner
      ? options.queryRunner.manager.createQueryBuilder()
      : this.repo.createQueryBuilder();

    try {
      await qb
        .insert()
        .into(IndexedEvent)
        .values({
          contractId,
          ledgerNumber,
          txHash,
          eventIndex,
        })
        .orIgnore("uq_indexed_event_identity")
        .execute();

      return true;
    } catch (err) {
      if (err instanceof Error && err.message.includes("unique constraint")) {
        return false;
      }

      throw err;
    }
  }
}