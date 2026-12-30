import type { DataSource, EntityManager } from "typeorm";
import { ClaimAction } from "./entity/ClaimAction.js";
import { DistributionBatch, DistributionStatus } from "./entity/DistributionBatch.js";

/** Payload required to persist a newly created distribution batch. */
export interface CreateBatchInput {
  distributionId: string;
  contractId: string;
  distributor: string;
  token: string;
  totalAmount: string;
  recipientCount: number;
  ledgerNumber: number;
  txHash: string;
}

/** Payload required to record a token claim against a batch. */
export interface RecordClaimInput {
  distributionId: string;
  claimant: string;
  amount: string;
  txHash: string;
  ledgerNumber: number;
  eventIndex: number;
  eventTimestamp: string;
}

/** The only status transitions the pause/resume handlers drive. */
export type PauseResumeStatus = DistributionStatus.ACTIVE | DistributionStatus.PAUSED;

/** Payload required to apply a pause/resume status change. */
export interface SetStatusInput {
  distributionId: string;
  status: PauseResumeStatus;
  /** Ledger the status-change event was observed at, used to reject stale writes. */
  ledgerNumber: number;
  /** ISO timestamp the event closed at, recorded on the matching status field. */
  changedAt: string;
}

/**
 * Explicit persistence API for distribution batches and claims.
 *
 * Methods are written to be safe under event replay: batch creation ignores
 * conflicting inserts, claim recording is keyed on a unique event identity, and
 * the derived `claimedAmount` is only incremented when a new claim row is
 * actually inserted.
 */
export interface DistributionPersistence {
  createBatch(input: CreateBatchInput): Promise<void>;
  recordClaim(input: RecordClaimInput): Promise<void>;
  setStatus(input: SetStatusInput): Promise<void>;
}

export interface DistributionFilters {
  creator?: string;
  token?: string;
  status?: DistributionStatus;
  paused?: boolean;
}

export interface DistributionListOptions extends DistributionFilters {
  limit?: number;
  offset?: number;
  /** ID of the last batch returned by the previous page. */
  cursor?: string;
  sortBy?: "createdAt" | "ledger";
  direction?: "ASC" | "DESC";
}

export interface DistributionPage {
  items: DistributionBatch[];
  nextCursor: string | null;
}

export interface DistributionSummary {
  totalDistributedAmount: string;
  totalClaimedAmount: string;
  activeBatchCount: string;
  pausedBatchCount: string;
}

function clampInteger(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.min(max, Math.max(min, Math.trunc(value)));
}

export class DistributionRepository implements DistributionPersistence {
  constructor(private readonly dataSource: DataSource | EntityManager) {}

  private distributionQuery(filters: DistributionFilters) {
    const query = this.dataSource.getRepository(DistributionBatch).createQueryBuilder("batch");
    if (filters.creator !== undefined) {
      query.andWhere('batch."distributor" = :creator', { creator: filters.creator });
    }
    if (filters.token !== undefined) {
      query.andWhere('batch."token" = :token', { token: filters.token });
    }
    if (filters.status !== undefined) {
      query.andWhere('batch."status" = :status', { status: filters.status });
    }
    if (filters.paused !== undefined) {
      query.andWhere(`batch."status" ${filters.paused ? "=" : "<>"} :pausedStatus`, {
        pausedStatus: DistributionStatus.PAUSED,
      });
    }
    return query;
  }

  /** List batches using an offset or an exclusive cursor. Do not combine them. */
  async listBatches(options: DistributionListOptions = {}): Promise<DistributionPage> {
    const limit = clampInteger(options.limit, 20, 1, 100);
    const offset = clampInteger(options.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    if (options.cursor !== undefined && offset !== 0) {
      throw new Error("Cursor and offset cannot be combined");
    }
    const direction = options.direction === "ASC" ? "ASC" : "DESC";
    const column = options.sortBy === "ledger" ? "ledgerNumber" : "createdAt";
    const query = this.distributionQuery(options);
    // Resolve the cursor in the database to preserve timestamp precision.
    if (options.cursor !== undefined) {
      const operator = direction === "ASC" ? ">" : "<";
      query.andWhere(
        `(batch."${column}", batch."id") ${operator} (SELECT "${column}", "id" FROM "distribution_batch" WHERE "id" = :cursor)`,
        { cursor: options.cursor },
      );
    }
    const rows = await query
      .orderBy(`batch."${column}"`, direction)
      .addOrderBy('batch."id"', direction)
      .offset(offset)
      .limit(limit + 1)
      .getMany();
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
  }

  /** Sum amounts in PostgreSQL without converting bigint values to numbers. */
  async getSummary(filters: DistributionFilters = {}): Promise<DistributionSummary> {
    const result = await this.distributionQuery(filters)
      .select('COALESCE(SUM(batch."totalAmount"), 0)::text', "totalDistributedAmount")
      .addSelect('COALESCE(SUM(batch."claimedAmount"), 0)::text', "totalClaimedAmount")
      .addSelect('COUNT(*) FILTER (WHERE batch."status" = :activeStatus)::text', "activeBatchCount")
      .addSelect(
        'COUNT(*) FILTER (WHERE batch."status" = :pausedStatusCount)::text',
        "pausedBatchCount",
      )
      .setParameters({
        activeStatus: DistributionStatus.ACTIVE,
        pausedStatusCount: DistributionStatus.PAUSED,
      })
      .getRawOne<DistributionSummary>();
    return (
      result ?? {
        totalDistributedAmount: "0",
        totalClaimedAmount: "0",
        activeBatchCount: "0",
        pausedBatchCount: "0",
      }
    );
  }

  /**
   * Inserts a distribution batch. A repeated `distribution_created` event for
   * the same on-chain ID is ignored rather than overwriting existing state.
   */
  async createBatch(input: CreateBatchInput): Promise<void> {
    await this.dataSource
      .getRepository(DistributionBatch)
      .createQueryBuilder()
      .insert()
      .into(DistributionBatch)
      .values({
        id: input.distributionId,
        uniqueRef: input.distributionId,
        contractId: input.contractId,
        distributor: input.distributor,
        token: input.token,
        totalAmount: input.totalAmount,
        claimedAmount: "0",
        recipientCount: input.recipientCount,
        status: DistributionStatus.ACTIVE,
        ledgerNumber: input.ledgerNumber,
        txHash: input.txHash,
      })
      .orIgnore()
      .execute();
  }

  /**
   * Records a claim and increments the batch's claimed total in one transaction.
   * The claim insert ignores duplicates on the unique event identity, and the
   * batch total is only advanced when a row is actually written, so replays do
   * not double-count.
   */
  async recordClaim(input: RecordClaimInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .insert()
        .into(ClaimAction)
        .values({
          batchId: input.distributionId,
          claimant: input.claimant,
          amount: input.amount,
          txHash: input.txHash,
          ledgerNumber: input.ledgerNumber,
          eventIndex: input.eventIndex,
          eventTimestamp: input.eventTimestamp,
        })
        .orIgnore()
        .execute();

      const inserted = (result.identifiers ?? []).some((id) => id != null);
      if (!inserted) {
        return;
      }

      await manager
        .createQueryBuilder()
        .update(DistributionBatch)
        .set({
          claimedAmount: () => `"claimedAmount" + :claimAmount`,
        })
        .where("id = :distributionId", { distributionId: input.distributionId })
        .setParameter("claimAmount", input.amount)
        .execute();
    });
  }

  /**
   * Applies a paused/resumed status change, recording the timestamp on the
   * matching field. No-op if the batch does not exist.
   *
   * The update is guarded by `statusLedger` so a stale (out-of-order) pause or
   * resume cannot overwrite state produced by a newer event — important when an
   * earlier event is retried after its sibling already advanced the status.
   */
  async setStatus(input: SetStatusInput): Promise<void> {
    const patch: Partial<DistributionBatch> =
      input.status === DistributionStatus.PAUSED
        ? { status: input.status, pausedAt: input.changedAt, statusLedger: input.ledgerNumber }
        : { status: input.status, resumedAt: input.changedAt, statusLedger: input.ledgerNumber };

    await this.dataSource
      .getRepository(DistributionBatch)
      .createQueryBuilder()
      .update(DistributionBatch)
      .set(patch)
      .where(
        '"id" = :distributionId AND ("statusLedger" IS NULL OR "statusLedger" <= :ledgerNumber)',
        { distributionId: input.distributionId, ledgerNumber: input.ledgerNumber },
      )
      .execute();
  }
}
