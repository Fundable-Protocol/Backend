const { MigrationInterface } = require('typeorm');

module.exports = class CreateIdempotencyRecords1760000000006 {
    name = 'CreateIdempotencyRecords1760000000006';

    async up(queryRunner) {
        await queryRunner.query(`
      CREATE TABLE "idempotency_records" (
        "id" text NOT NULL,
        "key" text NOT NULL,
        "user_id" text NOT NULL,
        "method" text NOT NULL,
        "path" text NOT NULL,
        "request_hash" text NOT NULL,
        "status_code" integer,
        "response_body" jsonb,
        "expires_at" TIMESTAMP(3) NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PK_idempotency_records_id" PRIMARY KEY ("id")
      )
    `);
        await queryRunner.query(
            `CREATE UNIQUE INDEX "idempotency_records_scope_idx" ON "idempotency_records" ("key", "user_id", "method", "path")`
        );
        await queryRunner.query(
            `CREATE INDEX "idempotency_records_expires_at_idx" ON "idempotency_records" ("expires_at")`
        );
    }

    async down(queryRunner) {
        await queryRunner.query(
            `DROP INDEX IF EXISTS "idempotency_records_expires_at_idx"`
        );
        await queryRunner.query(
            `DROP INDEX IF EXISTS "idempotency_records_scope_idx"`
        );
        await queryRunner.query(`DROP TABLE IF EXISTS "idempotency_records"`);
    }
};
