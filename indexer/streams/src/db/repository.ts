import type { DataSource } from "typeorm";
import { CancelAction } from "./entity/CancelAction.js";
import { Stream } from "./entity/Stream.js";
import { StreamStatus } from "./entity/StreamStatus.js";
import { WithdrawalAction } from "./entity/WithdrawalAction.js";

export interface CreateStreamInput {
  id: string;
  contractId: string;
  sender: string;
  recipient: string;
  token: string;
  depositedAmount: string;
  startTime: string;
  stopTime: string;
  ledger: number;
  ledgerClosedAt: string;
  status?: StreamStatus;
}

export interface FundStreamInput {
  streamId: string;
  amount: string;
  ledger: number;
  ledgerClosedAt: string;
}

export interface RecordWithdrawalInput {
  streamId: string;
  recipient: string;
  amount: string;
  transactionHash: string;
  ledger: number;
  ledgerClosedAt: string;
}

export interface RecordCancelInput {
  streamId: string;
  cancelledBy: string;
  senderBalance: string;
  recipientBalance: string;
  transactionHash: string;
  ledger: number;
  ledgerClosedAt: string;
}

export interface StreamPersistence {
  createStream(input: CreateStreamInput): Promise<void>;
  fundStream(input: FundStreamInput): Promise<void>;
  recordWithdrawal(input: RecordWithdrawalInput): Promise<void>;
  recordCancel(input: RecordCancelInput): Promise<void>;
}

/**
 * Withdrawals can drain a stream, so the persisted status is derived at write
 * time: a cancelled stream keeps `CANCELLED`, and a stream whose withdrawn
 * amount reached the deposited amount becomes `COMPLETED`.
 */
export class StreamRepository implements StreamPersistence {
  constructor(private readonly dataSource: DataSource) {}

  async createStream(input: CreateStreamInput): Promise<void> {
    await this.dataSource
      .getRepository(Stream)
      .createQueryBuilder()
      .insert()
      .into(Stream)
      .values({
        id: input.id,
        contractId: input.contractId,
        sender: input.sender,
        recipient: input.recipient,
        token: input.token,
        depositedAmount: input.depositedAmount,
        withdrawnAmount: "0",
        startTime: input.startTime,
        stopTime: input.stopTime,
        status: input.status ?? StreamStatus.ACTIVE,
        ledger: input.ledger,
        ledgerClosedAt: input.ledgerClosedAt,
      })
      // a replayed create must not overwrite state that later events produced
      .orIgnore()
      .execute();
  }

  async fundStream(input: FundStreamInput): Promise<void> {
    await this.dataSource
      .getRepository(Stream)
      .createQueryBuilder()
      .update(Stream)
      .set({
        depositedAmount: () => `"depositedAmount" + :fundAmount`,
        ledger: input.ledger,
        ledgerClosedAt: input.ledgerClosedAt,
      })
      .where("id = :id", { id: input.streamId })
      .setParameter("fundAmount", input.amount)
      .execute();
  }

  async recordWithdrawal(input: RecordWithdrawalInput): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager
        .createQueryBuilder()
        .insert()
        .into(WithdrawalAction)
        .values({
          streamId: input.streamId,
          recipient: input.recipient,
          amount: input.amount,
          transactionHash: input.transactionHash,
          ledger: input.ledger,
          ledgerClosedAt: input.ledgerClosedAt,
        })
        .execute();

      await manager
        .createQueryBuilder()
        .update(Stream)
        .set({
          withdrawnAmount: () => `"withdrawnAmount" + :withdrawalAmount`,
          status: () =>
            `CASE WHEN "status" = '${StreamStatus.CANCELLED}' THEN "status" ` +
            `WHEN "withdrawnAmount" + :withdrawalAmount >= "depositedAmount" ` +
            `THEN '${StreamStatus.COMPLETED}' ELSE "status" END`,
          ledger: input.ledger,
          ledgerClosedAt: input.ledgerClosedAt,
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
          cancelledBy: input.cancelledBy,
          senderBalance: input.senderBalance,
          recipientBalance: input.recipientBalance,
          transactionHash: input.transactionHash,
          ledger: input.ledger,
          ledgerClosedAt: input.ledgerClosedAt,
        })
        .execute();

      await manager
        .createQueryBuilder()
        .update(Stream)
        .set({
          status: StreamStatus.CANCELLED,
          ledger: input.ledger,
          ledgerClosedAt: input.ledgerClosedAt,
        })
        .where("id = :id", { id: input.streamId })
        .execute();
    });
  }
}
