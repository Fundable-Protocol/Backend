import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";

@Entity("stream")
export class Stream {
  @PrimaryColumn({
    type: "varchar",
    comment: "The unique ID of the stream (usually contract ID or deterministic stream ID)",
  })
  id!: string;

  @Index("IDX_stream_sender")
  @Column({ type: "varchar", comment: "The address of the sender" })
  sender!: string;

  @Index("IDX_stream_recipient")
  @Column({ type: "varchar", comment: "The address of the recipient" })
  recipient!: string;

  @Index("IDX_stream_token")
  @Column({ type: "varchar", comment: "The token asset address" })
  token!: string;

  @Column({
    type: "numeric",
    precision: 39,
    scale: 0,
    comment: "The total amount of tokens in the stream",
  })
  totalAmount!: string;

  @Column({
    type: "bigint",
    comment: "The start time of the stream as unix timestamp",
  })
  startTime!: string;

  @Column({
    type: "bigint",
    comment: "The end time of the stream as unix timestamp",
  })
  endTime!: string;

  @Column({
    type: "numeric",
    precision: 39,
    scale: 0,
    default: "0",
    comment: "Total amount withdrawn so far",
  })
  amountWithdrawn!: string;

  @Column({
    type: "boolean",
    default: false,
    comment: "Whether the stream was canceled",
  })
  canceled!: boolean;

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
}
