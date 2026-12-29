import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateLedgerCursor1767000000000 implements MigrationInterface {
  name = "CreateLedgerCursor1767000000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "ledger_cursor" (
        "id" BIGSERIAL NOT NULL,
        "source" text NOT NULL,
        "domain" text NOT NULL,
        "last_ledger_seq" bigint,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_ledger_cursor" PRIMARY KEY ("id"),
        CONSTRAINT "ledger_cursor_source_domain_uq" UNIQUE ("source", "domain"),
        CONSTRAINT "ledger_cursor_last_ledger_seq_nonnegative"
          CHECK ("last_ledger_seq" IS NULL OR "last_ledger_seq" >= 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "ledger_cursor_updated_at_idx"
        ON "ledger_cursor" ("updated_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "ledger_cursor"');
  }
}
