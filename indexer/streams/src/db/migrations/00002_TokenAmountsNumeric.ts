import type { MigrationInterface, QueryRunner } from "typeorm";

export class TokenAmountsNumeric1700000000002 implements MigrationInterface {
	async up(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "stream" ALTER COLUMN "totalAmount" TYPE numeric(39,0), ALTER COLUMN "amountWithdrawn" TYPE numeric(39,0)`,
		);
		await queryRunner.query(
			`ALTER TABLE "stream_withdrawal_action" ALTER COLUMN "amount" TYPE numeric(39,0)`,
		);
	}

	async down(queryRunner: QueryRunner): Promise<void> {
		await queryRunner.query(
			`ALTER TABLE "stream_withdrawal_action" ALTER COLUMN "amount" TYPE bigint`,
		);
		await queryRunner.query(
			`ALTER TABLE "stream" ALTER COLUMN "amountWithdrawn" TYPE bigint, ALTER COLUMN "totalAmount" TYPE bigint`,
		);
	}
}
