module.exports = class CreateWebhookTables1760000000004 {
  name = "CreateWebhookTables1760000000004"
  async up(queryRunner) {
    await queryRunner.query(`CREATE TYPE "webhook_delivery_status" AS ENUM('pending','delivered','failed')`)
    await queryRunner.query(`CREATE TABLE "webhook_subscription" (
      "id" text NOT NULL, "owner_id" text NOT NULL, "url" text NOT NULL,
      "events" jsonb NOT NULL DEFAULT '[]', "secret" text NOT NULL,
      "active" boolean NOT NULL DEFAULT true,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PK_webhook_subscription_id" PRIMARY KEY ("id"))`)
    await queryRunner.query(`CREATE INDEX "WebhookSubscription_owner_idx" ON "webhook_subscription" ("owner_id")`)
    await queryRunner.query(`CREATE TABLE "webhook_delivery" (
      "id" text NOT NULL, "subscription_id" text NOT NULL REFERENCES "webhook_subscription"("id") ON DELETE CASCADE,
      "event" text NOT NULL, "payload" jsonb NOT NULL, "attempt" integer NOT NULL DEFAULT 0,
      "status" "webhook_delivery_status" NOT NULL DEFAULT 'pending',
      "next_attempt_at" TIMESTAMP(3), "response_status" integer, "last_error" text,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "PK_webhook_delivery_id" PRIMARY KEY ("id"))`)
    await queryRunner.query(`CREATE INDEX "WebhookDelivery_due_idx" ON "webhook_delivery" ("status","next_attempt_at")`)
  }
  async down(queryRunner) {
    await queryRunner.query(`DROP TABLE "webhook_delivery"`)
    await queryRunner.query(`DROP TABLE "webhook_subscription"`)
    await queryRunner.query(`DROP TYPE "webhook_delivery_status"`)
  }
}
