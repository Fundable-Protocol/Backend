import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";

import { CancelAction } from "./CancelAction.js";
import { STREAM_STATUS_ENUM_NAME, StreamStatus } from "./StreamStatus.js";
import { WithdrawalAction } from "./WithdrawalAction.js";

/**
 * Persisted payment stream.
 *
 * Every column name matches the field name exposed by
 * `indexer/streams/schema.graphql` (`type Stream`) so the database, the
 * TypeORM metadata and the GraphQL schema cannot drift apart again.
 */
@Entity("stream")
export class Stream {
  @PrimaryColumn({ type: "varchar" })
  id!: string;

  /** Soroban contract that emitted the stream events. */
  @Index("idx_stream_contract_id")
  @Column({ type: "varchar", default: "" })
  contractId!: string;

  @Index("idx_stream_sender")
  @Column({ type: "varchar" })
  sender!: string;

  @Index("idx_stream_recipient")
  @Column({ type: "varchar" })
  recipient!: string;

  /** Token (SAC / SEP-41 contract ID) the stream is denominated in. */
  @Index("idx_stream_token")
  @Column({ type: "varchar" })
  token!: string;

  /** Total amount deposited into the stream, in token base units. */
  @Column({ type: "bigint", default: "0" })
  depositedAmount!: string;

  /** Amount already withdrawn by the recipient, in token base units. */
  @Column({ type: "bigint", default: "0" })
  withdrawnAmount!: string;

  /** Ledger close time the stream starts at (unix seconds). */
  @Column({ type: "bigint", default: "0" })
  startTime!: string;

  /** Ledger close time the stream stops at (unix seconds). */
  @Column({ type: "bigint", default: "0" })
  stopTime!: string;

  @Column({
    type: "enum",
    enum: StreamStatus,
    enumName: STREAM_STATUS_ENUM_NAME,
    default: StreamStatus.ACTIVE,
  })
  status!: StreamStatus;

  /** Ledger sequence of the last event applied to this stream. */
  @Column({ type: "integer", default: 0 })
  ledger!: number;

  /** ISO-8601 close time of `ledger`. */
  @Column({ type: "varchar", default: "" })
  ledgerClosedAt!: string;

  /**
   * Internal vesting analytics columns. They are not part of the GraphQL
   * `Stream` type; the balance projection reads them directly.
   */
  @Column({
    type: "bigint",
    nullable: true,
    comment: "Unix timestamp before which nothing vests (null when the stream has no cliff)",
  })
  cliffTime!: string | null;

  @Column({
    type: "bigint",
    nullable: true,
    comment: "Unix timestamp the stream was paused at (null while not paused)",
  })
  pausedAt!: string | null;

  @Column({ type: "bigint", nullable: true, comment: "Unix timestamp the stream was canceled at" })
  canceledAt!: string | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;

  /** Inverse of `WithdrawalAction.stream`. */
  @OneToMany(
    () => WithdrawalAction,
    (withdrawal) => withdrawal.stream,
  )
  withdrawals!: WithdrawalAction[];

  /** Inverse of `CancelAction.stream`. */
  @OneToOne(
    () => CancelAction,
    (cancel) => cancel.stream,
  )
  cancelAction!: CancelAction | null;
}
