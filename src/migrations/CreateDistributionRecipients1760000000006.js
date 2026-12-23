module.exports = class CreateDistributionRecipients1760000000006 {
    name = "CreateDistributionRecipients1760000000006"

    async up(queryRunner) {
        await queryRunner.query(`
            CREATE TABLE "distribution_recipient" (
                "distribution_id" text NOT NULL REFERENCES "Distribution" ("id") ON DELETE CASCADE,
                "address" text NOT NULL,
                "amount_base_units" numeric(78, 0) NOT NULL,
                "status" text NOT NULL DEFAULT 'unclaimed',
                "tx_hash" text,
                PRIMARY KEY ("distribution_id", "address"),
                CONSTRAINT "distribution_recipient_amount_positive" CHECK (amount_base_units > 0),
                CONSTRAINT "distribution_recipient_claim_state" CHECK (
                    (status = 'unclaimed' AND tx_hash IS NULL) OR
                    (status = 'claimed' AND tx_hash IS NOT NULL AND length(tx_hash) > 0)
                )
            )
        `)
    }

    async down(queryRunner) {
        await queryRunner.query('DROP TABLE "distribution_recipient"')
    }
}
