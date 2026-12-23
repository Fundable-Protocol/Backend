import type { DataSource, QueryRunner, Repository } from "typeorm";
import { IndexedEvent } from "./entity/IndexedEvent.js";

export class EventRepository {
  private repo: Repository<IndexedEvent>;

  constructor(private dataSource: DataSource) {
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
   * When a QueryRunner is provided, the insert uses that runner's connection,
   * participating in the same transaction as domain writes.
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
