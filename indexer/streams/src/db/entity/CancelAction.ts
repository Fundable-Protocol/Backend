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
 * A stream cancellation.
 *
 * Field names mirror `type CancelAction` in
 * `indexer/streams/schema.graphql`.
 */
@Entity("stream_cancel_action")
export class CancelAction {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "varchar" })
  streamId!: string;

  /** Address that cancelled the stream (sender or recipient). */
  @Column({ type: "varchar" })
  cancelledBy!: string;

  /** Sender balance returned at cancellation, in token base units. */
  @Column({ type: "bigint", default: "0" })
  senderBalance!: string;

  /** Recipient balance paid out at cancellation, in token base units. */
  @Column({ type: "bigint", default: "0" })
  recipientBalance!: string;

  /** Ledger sequence the cancellation was observed in. */
  @Column({ type: "integer", default: 0 })
  ledger!: number;

  /** ISO-8601 close time of `ledger`. */
  @Column({ type: "varchar", default: "" })
  ledgerClosedAt!: string;

  @Index("idx_cancel_action_transaction_hash")
  @Column({ type: "varchar" })
  transactionHash!: string;

  @CreateDateColumn()
  createdAt!: Date;

  @ManyToOne(() => Stream, { onDelete: "CASCADE" })
  @JoinColumn({ name: "streamId" })
  stream!: Stream;
}
