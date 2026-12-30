module.exports = class NormalizeStellarMuxedAddresses1766000000000 {
    name = 'NormalizeStellarMuxedAddresses1766000000000';

    async up(queryRunner) {
        await queryRunner.query(`ALTER TABLE "wallet" ADD COLUMN IF NOT EXISTS "muxed_id" text`);
        await queryRunner.query(`ALTER TABLE "donations" ADD COLUMN IF NOT EXISTS "donor_muxed_id" text`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "wallet_muxed_id_idx" ON "wallet" ("muxed_id")`);
        await queryRunner.query(`CREATE INDEX IF NOT EXISTS "donations_donor_muxed_id_idx" ON "donations" ("donor_muxed_id")`);
    }

    async down(queryRunner) {
        await queryRunner.query(`DROP INDEX IF EXISTS "donations_donor_muxed_id_idx"`);
        await queryRunner.query(`DROP INDEX IF EXISTS "wallet_muxed_id_idx"`);
        await queryRunner.query(`ALTER TABLE "donations" DROP COLUMN IF EXISTS "donor_muxed_id"`);
        await queryRunner.query(`ALTER TABLE "wallet" DROP COLUMN IF EXISTS "muxed_id"`);
    }
};
