import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Reconciles the stream tables with `indexer/streams/schema.graphql`.
 *
 * The original tables used different names for the same data as the GraphQL
 * schema (`totalAmount` vs `depositedAmount`, `amountWithdrawn` vs
 * `withdrawnAmount`, `endTime` vs `stopTime`, `canceler` vs `cancelledBy`,
 * `txHash` vs `transactionHash`) and were missing `contractId`, `ledger`,
 * `ledgerClosedAt`, `status` and the cancellation balances. This migration
 * renames the columns, adds the missing ones and drops the `canceled` boolean
 * in favour of the `StreamStatus` enum.
 */
export class ReconcileStreamSchema00002 implements MigrationInterface {
  name = "ReconcileStreamSchema00002";

  public async up(queryRunner: QueryRunner): Promise<void> {
    // --- stream -----------------------------------------------------------
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "totalAmount" TO "depositedAmount"`);
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "amountWithdrawn" TO "withdrawnAmount"`);
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "endTime" TO "stopTime"`);
    await queryRunner.query(`ALTER TABLE "stream" ALTER COLUMN "startTime" SET DEFAULT '0'`);

    await queryRunner.query(`ALTER TABLE "stream" ADD COLUMN "contractId" varchar NOT NULL DEFAULT ''`);
    await queryRunner.query(`ALTER TABLE "stream" ADD COLUMN "ledger" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "stream" ADD COLUMN "ledgerClosedAt" varchar NOT NULL DEFAULT ''`);

    await queryRunner.query(
      `CREATE TYPE "stream_status_enum" AS ENUM ('ACTIVE', 'CANCELLED', 'COMPLETED')`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream" ADD COLUMN "status" "stream_status_enum" NOT NULL DEFAULT 'ACTIVE'`,
    );
    // preserve the information the boolean carried
    await queryRunner.query(`UPDATE "stream" SET "status" = 'CANCELLED' WHERE "canceled" = true`);
    await queryRunner.query(`ALTER TABLE "stream" DROP COLUMN "canceled"`);

    await queryRunner.query(`CREATE INDEX "idx_stream_contract_id" ON "stream" ("contractId")`);
    await queryRunner.query(`CREATE INDEX "idx_stream_sender" ON "stream" ("sender")`);
    await queryRunner.query(`CREATE INDEX "idx_stream_recipient" ON "stream" ("recipient")`);

    // --- stream_withdrawal_action ----------------------------------------
    await queryRunner.query(
      `ALTER TABLE "stream_withdrawal_action" RENAME COLUMN "txHash" TO "transactionHash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_withdrawal_action" ADD COLUMN "ledger" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_withdrawal_action" ADD COLUMN "ledgerClosedAt" varchar NOT NULL DEFAULT ''`,
    );
    await queryRunner.query(`
      UPDATE "stream_withdrawal_action"
      SET "ledgerClosedAt" = to_char(to_timestamp("timestamp") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      WHERE "timestamp" > 0
    `);
    await queryRunner.query(`ALTER TABLE "stream_withdrawal_action" DROP COLUMN "timestamp"`);
    await queryRunner.query(
      `CREATE INDEX "idx_withdrawal_action_transaction_hash" ON "stream_withdrawal_action" ("transactionHash")`,
    );

    // --- stream_cancel_action --------------------------------------------
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" RENAME COLUMN "canceler" TO "cancelledBy"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" RENAME COLUMN "txHash" TO "transactionHash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" ADD COLUMN "senderBalance" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" ADD COLUMN "recipientBalance" bigint NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" ADD COLUMN "ledger" integer NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" ADD COLUMN "ledgerClosedAt" varchar NOT NULL DEFAULT ''`,
    );
    await queryRunner.query(`
      UPDATE "stream_cancel_action"
      SET "ledgerClosedAt" = to_char(to_timestamp("timestamp") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      WHERE "timestamp" > 0
    `);
    await queryRunner.query(`ALTER TABLE "stream_cancel_action" DROP COLUMN "timestamp"`);
    await queryRunner.query(
      `CREATE INDEX "idx_cancel_action_transaction_hash" ON "stream_cancel_action" ("transactionHash")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "idx_cancel_action_transaction_hash"`);
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" ADD COLUMN "timestamp" bigint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(`ALTER TABLE "stream_cancel_action" DROP COLUMN "ledgerClosedAt"`);
    await queryRunner.query(`ALTER TABLE "stream_cancel_action" DROP COLUMN "ledger"`);
    await queryRunner.query(`ALTER TABLE "stream_cancel_action" DROP COLUMN "recipientBalance"`);
    await queryRunner.query(`ALTER TABLE "stream_cancel_action" DROP COLUMN "senderBalance"`);
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" RENAME COLUMN "transactionHash" TO "txHash"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stream_cancel_action" RENAME COLUMN "cancelledBy" TO "canceler"`,
    );

    await queryRunner.query(`DROP INDEX "idx_withdrawal_action_transaction_hash"`);
    await queryRunner.query(
      `ALTER TABLE "stream_withdrawal_action" ADD COLUMN "timestamp" bigint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(`ALTER TABLE "stream_withdrawal_action" DROP COLUMN "ledgerClosedAt"`);
    await queryRunner.query(`ALTER TABLE "stream_withdrawal_action" DROP COLUMN "ledger"`);
    await queryRunner.query(
      `ALTER TABLE "stream_withdrawal_action" RENAME COLUMN "transactionHash" TO "txHash"`,
    );

    await queryRunner.query(`DROP INDEX "idx_stream_recipient"`);
    await queryRunner.query(`DROP INDEX "idx_stream_sender"`);
    await queryRunner.query(`DROP INDEX "idx_stream_contract_id"`);

    await queryRunner.query(`ALTER TABLE "stream" ADD COLUMN "canceled" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`UPDATE "stream" SET "canceled" = true WHERE "status" = 'CANCELLED'`);
    await queryRunner.query(`ALTER TABLE "stream" DROP COLUMN "status"`);
    await queryRunner.query(`DROP TYPE "stream_status_enum"`);
    await queryRunner.query(`ALTER TABLE "stream" DROP COLUMN "ledgerClosedAt"`);
    await queryRunner.query(`ALTER TABLE "stream" DROP COLUMN "ledger"`);
    await queryRunner.query(`ALTER TABLE "stream" DROP COLUMN "contractId"`);
    await queryRunner.query(`ALTER TABLE "stream" ALTER COLUMN "startTime" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "stopTime" TO "endTime"`);
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "withdrawnAmount" TO "amountWithdrawn"`);
    await queryRunner.query(`ALTER TABLE "stream" RENAME COLUMN "depositedAmount" TO "totalAmount"`);
  }
}
