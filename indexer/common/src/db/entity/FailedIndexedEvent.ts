import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";

/**
 * Dead-letter record for a Soroban event that failed to decode or handle.
 *
 * One row per deterministic event identity
 * (contractId, ledger, txHash, eventIndex): repeat failures increment
 * `retryCount` instead of creating duplicate rows, and the full raw payload
 * plus error/stack are kept so the event can be inspected and replayed
 * without losing ledger auditability. `resolvedAt` is set once a replay
 * succeeds. Recording a failure never advances the indexer cursor by
 * itself — callers decide explicitly whether to quarantine and move on.
 */
@Entity("failed_indexed_event")
@Unique("uq_failed_indexed_event_identity", ["contractId", "ledger", "txHash", "eventIndex"])
export class FailedIndexedEvent {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ type: "varchar" })
  contractId!: string;

  @Column({ type: "int" })
  ledger!: number;

  @Column({ type: "varchar" })
  txHash!: string;

  @Column({ type: "int" })
  eventIndex!: number;

  /** Full raw event payload exactly as received from the RPC. */
  @Column({ type: "jsonb" })
  rawPayload!: unknown;

  @Column({ type: "text" })
  errorMessage!: string;

  @Column({ type: "text", nullable: true })
  errorStack!: string | null;

  /** Number of recorded failures for this event identity (starts at 1). */
  @Column({ type: "int", default: 1 })
  retryCount!: number;

  /** Set when a replay of this event finally succeeds. */
  @Column({ type: "timestamptz", nullable: true })
  resolvedAt!: Date | null;

  @CreateDateColumn({ type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updatedAt!: Date;
}
