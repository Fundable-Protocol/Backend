import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from "typeorm";

@Entity("ledger_cursor")
@Unique("ledger_cursor_source_domain_uq", ["source", "domain"])
@Check(
  "ledger_cursor_last_ledger_seq_nonnegative",
  '"last_ledger_seq" IS NULL OR "last_ledger_seq" >= 0',
)
@Index("ledger_cursor_updated_at_idx", ["updatedAt"])
export class LedgerCursorEntity {
  @PrimaryGeneratedColumn("increment", { type: "bigint" })
  id!: bigint;

  @Column({ type: "text" })
  source!: string;

  @Column({ type: "text" })
  domain!: string;

  @Column({ name: "last_ledger_seq", type: "bigint", nullable: true })
  lastLedgerSeq!: bigint | null;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
