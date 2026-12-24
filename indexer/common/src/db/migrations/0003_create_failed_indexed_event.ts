import type { MigrationInterface, QueryRunner } from "typeorm";

export class CreateFailedIndexedEvent1766000000000 implements MigrationInterface {
  name = "CreateFailedIndexedEvent1766000000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "failed_indexed_event" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "contractId" varchar NOT NULL,
        "ledger" integer NOT NULL,
        "txHash" varchar NOT NULL,
        "eventIndex" integer NOT NULL,
        "rawPayload" jsonb NOT NULL,
        "errorMessage" text NOT NULL,
        "errorStack" text,
        "retryCount" integer NOT NULL DEFAULT 1,
        "resolvedAt" timestamptz,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_failed_indexed_event" PRIMARY KEY ("id"),
        CONSTRAINT "uq_failed_indexed_event_identity"
          UNIQUE ("contractId", "ledger", "txHash", "eventIndex")
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_failed_indexed_event_unresolved"
        ON "failed_indexed_event" ("resolvedAt")
        WHERE "resolvedAt" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "failed_indexed_event"`);
  }
}
