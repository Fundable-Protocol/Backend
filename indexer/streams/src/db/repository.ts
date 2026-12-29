import { IndexedEvent } from "@fundable-indexer/common";
import { Brackets, type DataSource, type EntityManager, type SelectQueryBuilder } from "typeorm";
import type { DataSource } from "typeorm";
import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";
import { Brackets, type DataSource, type SelectQueryBuilder } from "typeorm";
import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";
import {
  type IntegerLike,
  STREAM_STATUSES,
  type StreamBalanceProjection,
  type StreamStatus,
  type TokenBalanceSummary,
  projectStreamBalance,
  summarizeByToken,
  toBigInt,
} from "./projection.js";

export interface CreateStreamInput {
  id: string;
  sender: string;
  recipient: string;
  token: string;
  totalAmount: string;
  startTime: string;
  endTime: string;
  cliffTime?: string | null;
}

export interface FundStreamInput {
  streamId: string;
  amount: string;
}

export interface RecordWithdrawalInput {
  streamId: string;
  recipient: string;
  amount: string;
  txHash: string;
  timestamp: string;
}

export interface RecordCancelInput {
  streamId: string;
  canceler: string;
  txHash: string;
  timestamp: string;
}

export interface StreamUnitOfWork {
  createStream(input: CreateStreamInput): Promise<void>;
  fundStream(input: FundStreamInput): Promise<void>;
  recordWithdrawal(input: RecordWithdrawalInput): Promise<void>;
  recordCancel(input: RecordCancelInput): Promise<void>;
}

export interface StreamPartyFilter {
  sender?: string;
  recipient?: string;
  token?: string;
}

export interface ListStreamsFilter extends StreamPartyFilter {
  status?: StreamStatus | StreamStatus[];
  /** 1-based page number. Defaults to 1. */
  page?: number;
  /** Items per page. Defaults to 20, capped at 100. */
  pageSize?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

export interface TokenTvl {
  token: string;
  /** Sum of `totalAmount - amountWithdrawn` over active and paused streams, as a base-10 string. */
  tvl: string;
  streamCount: number;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

const STREAM_ALIAS = "stream";

const col = (name: keyof Stream): string => `"${STREAM_ALIAS}"."${name}"`;

/**
 * SQL mirror of `deriveStreamStatus`. Keep the two in sync: each stream matches exactly one.
 * Amount comparisons run on Postgres bigint columns, never on floats.
 */
export const STREAM_STATUS_SQL: Record<StreamStatus, string> = {
  cancelled: `${col("canceled")} = true`,
  paused: `(${col("canceled")} = false AND ${col("pausedAt")} IS NOT NULL)`,
  completed: `(${col("canceled")} = false AND ${col("pausedAt")} IS NULL AND ${col("amountWithdrawn")} >= ${col("totalAmount")})`,
  active: `(${col("canceled")} = false AND ${col("pausedAt")} IS NULL AND ${col("amountWithdrawn")} < ${col("totalAmount")})`,
};

const positiveInt = (value: number | undefined, fallback: number, field: string): number => {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${field} must be a positive integer, got ${value}`);
  }
  return value;
};

const normalizeStatuses = (status: ListStreamsFilter["status"]): StreamStatus[] => {
  if (status === undefined) return [];
  const statuses = Array.isArray(status) ? status : [status];
  for (const s of statuses) {
    if (!(STREAM_STATUSES as readonly string[]).includes(s)) {
      throw new RangeError(`Unknown stream status: ${s}`);
    }
  }
  return [...new Set(statuses)];
};

const PG_UNIQUE_VIOLATION_CODE = "23505";
const INDEXED_EVENT_UNIQUE_CONSTRAINT = "uq_indexed_event_identity";

export interface EventIdentity {
  contractId: string;
  ledgerNumber: number;
  txHash: string;
  eventIndex: number;
}

export interface EventTransactionResult {
  alreadyProcessed: boolean;
}

export interface StreamPersistence extends StreamUnitOfWork {
  withEventTransaction(
    identity: EventIdentity,
    work: (tx: StreamUnitOfWork) => Promise<void>,
  ): Promise<EventTransactionResult>;
}

interface DatabaseErrorLike {
  code?: unknown;
  constraint?: unknown;
  message?: unknown;
  driverError?: {
    code?: unknown;
    constraint?: unknown;
    message?: unknown;
  };
}

function isIdentityUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== "object") {
    return false;
  }

  const candidate = err as DatabaseErrorLike;
  const code = candidate.driverError?.code ?? candidate.code;
  const constraint = candidate.driverError?.constraint ?? candidate.constraint;

  if (code === PG_UNIQUE_VIOLATION_CODE) {
    return constraint === undefined || constraint === INDEXED_EVENT_UNIQUE_CONSTRAINT;
  }

  if (typeof code === "string" && /^[0-9A-Z]{5}$/i.test(code)) {
    return false;
  }

  const message =
    typeof candidate.driverError?.message === "string"
      ? candidate.driverError.message
      : typeof candidate.message === "string"
        ? candidate.message
        : "";

  const lower = message.toLowerCase();
  return (
    lower.includes("unique constraint") ||
    lower.includes("duplicate key value violates unique constraint") ||
    lower.includes(INDEXED_EVENT_UNIQUE_CONSTRAINT)
  );
}

async function createStreamWithManager(
  manager: EntityManager,
  input: CreateStreamInput,
): Promise<void> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(Stream)
    .values({
      id: input.id,
      sender: input.sender,
      recipient: input.recipient,
      token: input.token,
      totalAmount: input.totalAmount,
      startTime: input.startTime,
      endTime: input.endTime,
      cliffTime: input.cliffTime ?? null,
      amountWithdrawn: "0",
      canceled: false,
    })
    .orIgnore()
    .execute();
}

async function fundStreamWithManager(
  manager: EntityManager,
  input: FundStreamInput,
): Promise<void> {
  await manager
    .createQueryBuilder()
    .update(Stream)
    .set({
      totalAmount: () => `"totalAmount" + :fundAmount`,
    })
    .where("id = :id", { id: input.streamId })
    .setParameter("fundAmount", input.amount)
    .execute();
}

async function recordWithdrawalWithManager(
  manager: EntityManager,
  input: RecordWithdrawalInput,
): Promise<void> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(WithdrawalAction)
    .values({
      streamId: input.streamId,
      recipient: input.recipient,
      amount: input.amount,
      txHash: input.txHash,
      timestamp: input.timestamp,
    })
    .execute();

  await manager
    .createQueryBuilder()
    .update(Stream)
    .set({
      amountWithdrawn: () => `"amountWithdrawn" + :withdrawalAmount`,
    })
    .where("id = :id", { id: input.streamId })
    .setParameter("withdrawalAmount", input.amount)
    .execute();
}

async function recordCancelWithManager(
  manager: EntityManager,
  input: RecordCancelInput,
): Promise<void> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(CancelAction)
    .values({
      streamId: input.streamId,
      canceler: input.canceler,
      txHash: input.txHash,
      timestamp: input.timestamp,
    })
    .execute();

  await manager
    .createQueryBuilder()
    .update(Stream)
    .set({
      canceled: true,
      canceledAt: input.timestamp,
    })
    .where("id = :id", { id: input.streamId })
    .execute();
}

export class StreamRepository implements StreamPersistence {
  constructor(private readonly dataSource: DataSource) {}

  private createUnitOfWork(manager: EntityManager): StreamUnitOfWork {
    return {
      createStream: (input) => createStreamWithManager(manager, input),
      fundStream: (input) => fundStreamWithManager(manager, input),
      recordWithdrawal: (input) => recordWithdrawalWithManager(manager, input),
      recordCancel: (input) => recordCancelWithManager(manager, input),
    };
  }

  /**
   * Executes event identity recording and stream domain writes atomically in a single transaction.
   * A unique constraint violation on the event identity row is treated as already processed.
   */
  async withEventTransaction(
    identity: EventIdentity,
    work: (tx: StreamUnitOfWork) => Promise<void>,
  ): Promise<EventTransactionResult> {
    let duplicateError: unknown = null;

    try {
      await this.dataSource.transaction(async (manager) => {
        try {
          await manager
            .createQueryBuilder()
            .insert()
            .into(IndexedEvent)
            .values({
              contractId: identity.contractId,
              ledgerNumber: identity.ledgerNumber,
              txHash: identity.txHash,
              eventIndex: identity.eventIndex,
            })
            .execute();
        } catch (err) {
          if (isIdentityUniqueViolation(err)) {
            duplicateError = err;
          }
          throw err;
        }

        await work(this.createUnitOfWork(manager));
      });
    } catch (err) {
      if (duplicateError !== null && err === duplicateError) {
        return { alreadyProcessed: true };
      }
      throw err;
    }

    return { alreadyProcessed: false };
  }

  async createStream(input: CreateStreamInput): Promise<void> {
    await this.dataSource
      .getRepository(Stream)
      .createQueryBuilder()
      .insert()
      .into(Stream)
      .values({
        id: input.id,
        sender: input.sender,
        recipient: input.recipient,
        token: input.token,
        totalAmount: input.totalAmount,
        startTime: input.startTime,
        endTime: input.endTime,
        cliffTime: input.cliffTime ?? null,
        amountWithdrawn: "0",
        canceled: false,
      })
      .orIgnore() // Ignore duplicates on primary key
      .execute();
  }

  async fundStream(input: FundStreamInput): Promise<void> {
    await fundStreamWithManager(this.dataSource.manager, input);
  }

  async recordWithdrawal(input: RecordWithdrawalInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .insert()
        .into(WithdrawalAction)
        .values({
          streamId: input.streamId,
          recipient: input.recipient,
          amount: input.amount,
          txHash: input.txHash,
          timestamp: input.timestamp,
        })
        .execute(); // uuid primary key will always insert, but we should make sure we don't double count if same txHash etc.

      // Actually, wait, if event is replayed, the event index will prevent it. So we don't need orIgnore on uuid.

      await manager
        .createQueryBuilder()
        .update(Stream)
        .set({
          amountWithdrawn: () => `"amountWithdrawn" + :withdrawalAmount`,
        })
        .where("id = :id", { id: input.streamId })
        .setParameter("withdrawalAmount", input.amount)
        .execute();
    });
  }

  async recordCancel(input: RecordCancelInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .insert()
        .into(CancelAction)
        .values({
          streamId: input.streamId,
          canceler: input.canceler,
          txHash: input.txHash,
          timestamp: input.timestamp,
        })
        .execute();

      await manager
        .createQueryBuilder()
        .update(Stream)
        .set({
          canceled: true,
          canceledAt: input.timestamp,
        })
        .where("id = :id", { id: input.streamId })
        .execute();
    });
  }

  async getStream(id: string): Promise<Stream | null> {
    return this.dataSource.getRepository(Stream).findOne({ where: { id } });
  }

  /** Deterministic projection of a single stream's balance at `at` (unix seconds). */
  projectBalance(stream: Stream, at: IntegerLike): StreamBalanceProjection {
    return projectStreamBalance(stream, at);
  }

  async getStreamProjection(id: string, at: IntegerLike): Promise<StreamBalanceProjection | null> {
    toBigInt(at, "at");
    const stream = await this.getStream(id);
    return stream ? projectStreamBalance(stream, at) : null;
  }

  /**
   * Paginated stream listing filtered by sender, recipient, token and status.
   * Ordered newest first, with the id as a tie-breaker so pages are stable.
   */
  async listStreams(filter: ListStreamsFilter = {}): Promise<Page<Stream>> {
    const page = positiveInt(filter.page, 1, "page");
    const pageSize = Math.min(
      positiveInt(filter.pageSize, DEFAULT_PAGE_SIZE, "pageSize"),
      MAX_PAGE_SIZE,
    );
    const statuses = normalizeStatuses(filter.status);

    const qb = this.applyPartyFilter(this.streamQuery(), filter);

    if (statuses.length > 0) {
      qb.andWhere(
        new Brackets((sub) => {
          for (const status of statuses) sub.orWhere(STREAM_STATUS_SQL[status]);
        }),
      );
    }

    const [items, total] = await qb
      .orderBy(`${STREAM_ALIAS}.createdAt`, "DESC")
      .addOrderBy(`${STREAM_ALIAS}.id`, "ASC")
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getManyAndCount();

    return { items, total, page, pageSize, hasMore: page * pageSize < total };
  }

  /**
   * Total value locked in active and paused streams, grouped by token.
   * Summed in Postgres as bigint/numeric and returned as exact strings.
   */
  async getActiveTvl(filter: StreamPartyFilter = {}): Promise<TokenTvl[]> {
    const qb = this.applyPartyFilter(this.streamQuery(), filter)
      .andWhere(
        new Brackets((sub) => {
          sub.orWhere(STREAM_STATUS_SQL.active).orWhere(STREAM_STATUS_SQL.paused);
        }),
      )
      .select(col("token"), "token")
      .addSelect(`COALESCE(SUM(${col("totalAmount")} - ${col("amountWithdrawn")}), 0)::text`, "tvl")
      .addSelect("COUNT(*)::text", "streamCount")
      .groupBy(col("token"))
      .orderBy(col("token"), "ASC");

    const rows = await qb.getRawMany<{ token: string; tvl: string; streamCount: string }>();
    return rows.map((row) => ({
      token: row.token,
      tvl: toBigInt(String(row.tvl), "tvl").toString(),
      streamCount: Number.parseInt(String(row.streamCount), 10),
    }));
  }

  /**
   * Streamed-to-date, withdrawn, withdrawable and locked totals per token for the
   * streams matching `filter`, projected at `at`.
   */
  async getBalanceSummary(
    filter: StreamPartyFilter,
    at: IntegerLike,
  ): Promise<TokenBalanceSummary[]> {
    toBigInt(at, "at");
    const streams = await this.applyPartyFilter(this.streamQuery(), filter)
      .orderBy(`${STREAM_ALIAS}.id`, "ASC")
      .getMany();

    return summarizeByToken(
      streams.map((stream) => ({
        token: stream.token,
        projection: projectStreamBalance(stream, at),
      })),
    );
  }

  private streamQuery(): SelectQueryBuilder<Stream> {
    return this.dataSource.getRepository(Stream).createQueryBuilder(STREAM_ALIAS);
  }

  private applyPartyFilter(
    qb: SelectQueryBuilder<Stream>,
    filter: StreamPartyFilter,
  ): SelectQueryBuilder<Stream> {
    if (filter.sender !== undefined)
      qb.andWhere(`${col("sender")} = :sender`, { sender: filter.sender });
    if (filter.recipient !== undefined) {
      qb.andWhere(`${col("recipient")} = :recipient`, { recipient: filter.recipient });
    }
    if (filter.token !== undefined)
      qb.andWhere(`${col("token")} = :token`, { token: filter.token });
    return qb;
  }
}
