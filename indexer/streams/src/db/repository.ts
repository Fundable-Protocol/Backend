import { IndexedEvent } from "@fundable-indexer/common";
import type { DataSource, EntityManager } from "typeorm";
import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";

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

export interface CreateStreamInput {
  id: string;
  sender: string;
  recipient: string;
  token: string;
  totalAmount: string;
  startTime: string;
  endTime: string;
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
    await createStreamWithManager(this.dataSource.manager, input);
  }

  async fundStream(input: FundStreamInput): Promise<void> {
    await fundStreamWithManager(this.dataSource.manager, input);
  }

  async recordWithdrawal(input: RecordWithdrawalInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await recordWithdrawalWithManager(manager, input);
    });
  }

  async recordCancel(input: RecordCancelInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await recordCancelWithManager(manager, input);
    });
  }
}
