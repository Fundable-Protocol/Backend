import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";

import { Stream } from "./Stream.js";

/**
 * A withdrawal against a stream.
 *
 * Field names mirror `type WithdrawalAction` in
 * `indexer/streams/schema.graphql`.
 */
@Entity("stream_withdrawal_action")
export class WithdrawalAction {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "varchar" })
  streamId!: string;

  @Column({ type: "varchar" })
  recipient!: string;

  /** Amount withdrawn, in token base units. */
  @Column({ type: "bigint", default: "0" })
  amount!: string;

  /** Ledger sequence the withdrawal was observed in. */
  @Column({ type: "integer", default: 0 })
  ledger!: number;

  /** ISO-8601 close time of `ledger`. */
  @Column({ type: "varchar", default: "" })
  ledgerClosedAt!: string;

  @Index("idx_withdrawal_action_transaction_hash")
  @Column({ type: "varchar" })
  transactionHash!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @ManyToOne(() => Stream, { onDelete: "CASCADE" })
  @JoinColumn({ name: "streamId" })
  stream!: Stream;
}
