import type { MigrationInterface, QueryRunner } from "typeorm";

export class StreamAnalyticsColumns1797711587103 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "stream"
        ADD COLUMN "cliffTime" bigint NULL,
        ADD COLUMN "pausedAt" bigint NULL,
        ADD COLUMN "canceledAt" bigint NULL;

      -- Backfill cancel times for streams canceled before this column existed.
      UPDATE "stream" s
        SET "canceledAt" = c."timestamp"
        FROM (
          SELECT "streamId", MIN("timestamp") AS "timestamp"
          FROM "stream_cancel_action"
          GROUP BY "streamId"
        ) c
        WHERE c."streamId" = s."id" AND s."canceled" = true;

      CREATE INDEX "IDX_stream_sender" ON "stream" ("sender");
      CREATE INDEX "IDX_stream_recipient" ON "stream" ("recipient");
      CREATE INDEX "IDX_stream_token" ON "stream" ("token");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "IDX_stream_token";
      DROP INDEX "IDX_stream_recipient";
      DROP INDEX "IDX_stream_sender";
      ALTER TABLE "stream"
        DROP COLUMN "canceledAt",
        DROP COLUMN "pausedAt",
        DROP COLUMN "cliffTime";
    `);
  }
}
