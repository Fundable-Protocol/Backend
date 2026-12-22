module.exports = class AddAuthColumnsAndNonces1760000000006 {
  name = "AddAuthColumnsAndNonces1760000000006"

  async up(queryRunner) {
    await queryRunner.query(`
      ALTER TABLE "User"
      ADD COLUMN IF NOT EXISTS "password_hash" text
    `)

    await queryRunner.query(`
      ALTER TABLE "User"
      ADD COLUMN IF NOT EXISTS "role" text NOT NULL DEFAULT 'user'
    `)

    // Wallet-only accounts have no email address.
    await queryRunner.query(`
      ALTER TABLE "User"
      ALTER COLUMN "email" DROP NOT NULL
    `)

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "auth_nonces" (
        "nonce" text NOT NULL,
        "address" text NOT NULL,
        "message" text NOT NULL,
        "expires_at" TIMESTAMP(3) NOT NULL,
        "used_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PK_auth_nonces_nonce" PRIMARY KEY ("nonce")
      )
    `)

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "auth_nonces_address_idx" ON "auth_nonces" ("address")
    `)

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "auth_nonces_expires_at_idx" ON "auth_nonces" ("expires_at")
    `)
  }

  async down(queryRunner) {
    await queryRunner.query(`DROP INDEX IF EXISTS "auth_nonces_expires_at_idx"`)
    await queryRunner.query(`DROP INDEX IF EXISTS "auth_nonces_address_idx"`)
    await queryRunner.query(`DROP TABLE IF EXISTS "auth_nonces"`)

    await queryRunner.query(`DELETE FROM "User" WHERE "email" IS NULL`)
    await queryRunner.query(`ALTER TABLE "User" ALTER COLUMN "email" SET NOT NULL`)
    await queryRunner.query(`ALTER TABLE "User" DROP COLUMN IF EXISTS "role"`)
    await queryRunner.query(`ALTER TABLE "User" DROP COLUMN IF EXISTS "password_hash"`)
  }
}
