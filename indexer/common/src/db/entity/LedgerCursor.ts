import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique } from "typeorm";

@Entity("ledger_cursor")
@Unique("ledger_cursor_source_domain_uq", ["source", "domain"])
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

  @CreateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}
