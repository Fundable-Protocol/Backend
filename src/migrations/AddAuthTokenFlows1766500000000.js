module.exports = class AddAuthTokenFlows1766500000000 {
    name = 'AddAuthTokenFlows1766500000000';

    async up(queryRunner) {
        await queryRunner.query(`
            ALTER TABLE "User"
            ADD COLUMN "password_hash" text,
            ADD COLUMN "email_verified" boolean NOT NULL DEFAULT false
        `);

        await queryRunner.query(`
            CREATE TABLE "auth_tokens" (
                "id" text NOT NULL,
                "user_id" text NOT NULL,
                "token_type" varchar(32) NOT NULL
                    CHECK ("token_type" IN ('password_reset', 'email_verification')),
                "token_hash" char(64) NOT NULL,
                "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
                "expires_at" TIMESTAMP(3) NOT NULL,
                "used_at" TIMESTAMP(3),
                CONSTRAINT "PK_auth_tokens_id" PRIMARY KEY ("id"),
                CONSTRAINT "UQ_auth_tokens_token_hash" UNIQUE ("token_hash"),
                CONSTRAINT "FK_auth_tokens_user_id" FOREIGN KEY ("user_id")
                    REFERENCES "User" ("id") ON DELETE CASCADE
            )
        `);

        await queryRunner.query(`
            CREATE INDEX "auth_tokens_user_type_used_idx"
            ON "auth_tokens" ("user_id", "token_type", "used_at")
        `);
    }

    async down(queryRunner) {
        await queryRunner.query(
            'DROP INDEX IF EXISTS "auth_tokens_user_type_used_idx"'
        );
        await queryRunner.query('DROP TABLE IF EXISTS "auth_tokens"');
        await queryRunner.query(`
            ALTER TABLE "User"
            DROP COLUMN "email_verified",
            DROP COLUMN "password_hash"
        `);
    }
};
