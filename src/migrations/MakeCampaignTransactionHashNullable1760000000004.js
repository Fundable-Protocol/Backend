const { MigrationInterface, QueryRunner } = require("typeorm");

module.exports = class MakeCampaignTransactionHashNullable1760000000004 {
  name = "MakeCampaignTransactionHashNullable1760000000004";

  async up(queryRunner) {
    await queryRunner.query(
      `ALTER TABLE "campaigns" ALTER COLUMN "transaction_hash" DROP NOT NULL`
    );
  }

  async down(queryRunner) {
    // Rows created as reservations before the chain call may have a NULL
    // transaction_hash. Backfill them with an empty string so the NOT NULL
    // constraint can be restored without failing on existing data.
    await queryRunner.query(
      `UPDATE "campaigns" SET "transaction_hash" = '' WHERE "transaction_hash" IS NULL`
    );
    await queryRunner.query(
      `ALTER TABLE "campaigns" ALTER COLUMN "transaction_hash" SET NOT NULL`
    );
  }
};
