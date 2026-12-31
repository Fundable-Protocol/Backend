import { MigrationInterface, QueryRunner } from 'typeorm';

export class MakeCampaignTransactionHashNullable1760000000004
  implements MigrationInterface
{
  name = 'MakeCampaignTransactionHashNullable1760000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "campaigns" ALTER COLUMN "transaction_hash" DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Rows created as reservations before the chain call may have a NULL
    // transaction_hash. Backfill them with an empty string so the NOT NULL
    // constraint can be restored without failing on existing data.
    await queryRunner.query(
      `UPDATE "campaigns" SET "transaction_hash" = '' WHERE "transaction_hash" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "campaigns" ALTER COLUMN "transaction_hash" SET NOT NULL`,
    );
  }
}