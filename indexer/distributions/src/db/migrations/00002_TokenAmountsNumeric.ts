import type { MigrationInterface, QueryRunner } from "typeorm";

export class DistributionTokenAmountsNumeric1700000000002
	implements MigrationInterface
{
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "distribution_batch" ALTER COLUMN "totalAmount" TYPE numeric(39,0), ALTER COLUMN "claimedAmount" TYPE numeric(39,0)`,
		);
		await queryRunner.query(
			`ALTER TABLE "distribution_claim_action" ALTER COLUMN "amount" TYPE numeric(39,0)`,
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "distribution_claim_action" ALTER COLUMN "amount" TYPE bigint`,
		);
		await queryRunner.query(
			`ALTER TABLE "distribution_batch" ALTER COLUMN "claimedAmount" TYPE bigint, ALTER COLUMN "totalAmount" TYPE bigint`,
		);
	}
}
