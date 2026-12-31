import type { DataSource, EntityManager, QueryRunner, Repository } from "typeorm";
import type { EventIdentity } from "../handlers/transactional.js";

import { type DataSource, IsNull, type Repository } from "typeorm";
import { FailedIndexedEvent } from "./entity/FailedIndexedEvent.js";
import type { DataSource, QueryRunner, Repository } from "typeorm";

import { type DataSource, IsNull, type QueryRunner, type Repository } from "typeorm";
import { FailedIndexedEvent } from "./entity/FailedIndexedEvent.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

export interface FailedEventInput {
  contractId: string;
  ledger: number;
  txHash: string;
  eventIndex: number;
  /** Full raw event payload exactly as received from the RPC. */
  rawPayload: unknown;
  error: unknown;
}

export interface FailedEventIdentity {
  contractId: string;
  ledger: number;
  txHash: string;
  eventIndex: number;
}

export class EventRepository {
  private repo: Repository<IndexedEvent>;
  private failedRepo: Repository<FailedIndexedEvent>;

  constructor(private dataSource: DataSource | EntityManager) {
    this.repo = this.dataSource.getRepository(IndexedEvent);
    this.failedRepo = this.dataSource.getRepository(FailedIndexedEvent);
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

  /**
   * Records a failed decode/handler attempt in the dead-letter table.
   *
   * Atomic upsert on the deterministic event identity: the first failure
   * inserts a row with retryCount = 1, repeat failures of the same event
   * increment retryCount and refresh the raw payload / error context
   * instead of creating duplicate rows. A previously resolved event that
   * fails again is reopened (resolvedAt cleared). This only persists the
   * failure — it never advances the indexer cursor.
   */
  async recordFailedEvent(input: FailedEventInput): Promise<FailedIndexedEvent> {
    const errorMessage = input.error instanceof Error ? input.error.message : String(input.error);
    const errorStack = input.error instanceof Error ? (input.error.stack ?? null) : null;

    const rows: FailedIndexedEvent[] = await this.dataSource.query(
      `INSERT INTO "failed_indexed_event"
         ("contractId", "ledger", "txHash", "eventIndex", "rawPayload",
          "errorMessage", "errorStack", "retryCount")
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 1)
       ON CONFLICT ("contractId", "ledger", "txHash", "eventIndex")
       DO UPDATE SET
         "rawPayload" = EXCLUDED."rawPayload",
         "errorMessage" = EXCLUDED."errorMessage",
         "errorStack" = EXCLUDED."errorStack",
         "retryCount" = "failed_indexed_event"."retryCount" + 1,
         "resolvedAt" = NULL,
         "updatedAt" = now()
       RETURNING *`,
      [
        input.contractId,
        input.ledger,
        input.txHash,
        input.eventIndex,
        JSON.stringify(input.rawPayload ?? null),
        errorMessage,
        errorStack,
      ],
    );
    return rows[0] as FailedIndexedEvent;
  }

  /** Lists quarantined events that have not been resolved yet, oldest first. */
  async listUnresolvedFailedEvents(limit = 100): Promise<FailedIndexedEvent[]> {
    return this.failedRepo.find({
2      where: { resolvedAt: IsNull() },
      order: { createdAt: "ASC" },
      take: limit,
    });
  }

  /**
   * Replays one quarantined event through `handler` with its stored raw
   * payload. On success the row is marked resolved (resolvedAt set) and
   * true is returned. On failure the attempt is recorded (retryCount
   * incremented, error refreshed) and the handler error is rethrown so the
   * caller cannot silently skip the event. Returns false when no
   * unresolved row exists for the identity.
   */
  async replayFailedEvent(
    identity: FailedEventIdentity,
    handler: (rawPayload: unknown) => Promise<void>,
  ): Promise<boolean> {
    const failed = await this.failedRepo.findOne({ where: { ...identity } });
    if (!failed || failed.resolvedAt) {
      return false;
    }

    try {
      await handler(failed.rawPayload);
    } catch (error) {
      await this.recordFailedEvent({ ...identity, rawPayload: failed.rawPayload, error });
      throw error;
    }

    await this.failedRepo.update({ id: failed.id }, { resolvedAt: new Date() });
    return true;
  }
}