module.exports = class CreateApiKeys1797800000000 {
  name = "CreateApiKeys1797800000000";

  async up(queryRunner) {
    await queryRunner.query(`
      CREATE TABLE "api_keys" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" text NOT NULL,
        "name" varchar(100) NOT NULL,
        "key_hash" char(64) NOT NULL,
        "prefix" varchar(16) NOT NULL,
        "scopes" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "last_used_at" TIMESTAMP(3),
        "revoked_at" TIMESTAMP(3),
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "PK_api_keys_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_api_keys_key_hash" UNIQUE ("key_hash"),
        CONSTRAINT "FK_api_keys_user_id" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`CREATE INDEX "api_keys_prefix_idx" ON "api_keys" ("prefix")`);
    await queryRunner.query(`CREATE INDEX "api_keys_user_id_idx" ON "api_keys" ("user_id")`);
  }

  async down(queryRunner) {
    await queryRunner.query(`DROP INDEX IF EXISTS "api_keys_user_id_idx"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "api_keys_prefix_idx"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "api_keys"`);
  }
};
