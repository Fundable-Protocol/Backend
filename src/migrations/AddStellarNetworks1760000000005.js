// Extends the shared Postgres "network" enum type used by wallet,
// distribution, donation and fee config rows. ALTER TYPE ... ADD VALUE
// cannot run inside a transaction block with other statements on older
// Postgres, so each value is added in its own statement; IF NOT EXISTS
// keeps re-runs safe on empty and seeded databases.
module.exports = class AddStellarNetworks1760000000005 {
  name = "AddStellarNetworks1760000000005"
  transaction = false

  async up(queryRunner) {
    await queryRunner.query(`ALTER TYPE "network" ADD VALUE IF NOT EXISTS 'stellar_mainnet'`)
    await queryRunner.query(`ALTER TYPE "network" ADD VALUE IF NOT EXISTS 'stellar_testnet'`)
  }

  async down(queryRunner) {
    // Postgres cannot drop enum values. Recreate the type without the
    // Stellar values, mapping any Stellar rows back to the ambiguous
    // mainnet/testnet values so the cast cannot fail on seeded data.
    const columns = [
      ["wallet", "network"],
      ["Distribution", "network"],
      ["donations", "network"],
      ["FeeConfig", "network"],
    ]
    await queryRunner.query(`CREATE TYPE "network_old" AS ENUM('mainnet','testnet','polygon','bsc','arbitrum','optimism')`)
    for (const [table, column] of columns) {
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" DROP DEFAULT`)
      await queryRunner.query(
        `ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE "network_old" USING (CASE "${column}"::text WHEN 'stellar_mainnet' THEN 'mainnet' WHEN 'stellar_testnet' THEN 'testnet' ELSE "${column}"::text END)::"network_old"`
      )
    }
    for (const table of ["wallet", "Distribution", "donations"]) {
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "network" SET DEFAULT 'mainnet'`)
    }
    await queryRunner.query(`DROP TYPE "network"`)
    await queryRunner.query(`ALTER TYPE "network_old" RENAME TO "network"`)
  }
}
