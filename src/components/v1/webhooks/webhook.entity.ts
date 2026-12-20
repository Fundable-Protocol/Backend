import { Entity, Column, PrimaryColumn, CreateDateColumn, UpdateDateColumn, Index, BeforeInsert } from "typeorm"
import { randomUUID as uuid } from "crypto"

export enum WebhookDeliveryStatus {
  PENDING = "pending",
  DELIVERED = "delivered",
  FAILED = "failed",
}

@Entity("webhook_subscription")
@Index("WebhookSubscription_owner_idx", ["ownerId"])
export class WebhookSubscriptionEntity {
  @PrimaryColumn("text") id: string
  @Column("text", { name: "owner_id" }) ownerId: string
  @Column("text") url: string
  @Column("jsonb", { default: () => "'[]'" }) events: string[]
  @Column("text") secret: string
  @Column("boolean", { default: true }) active: boolean
  @CreateDateColumn({ name: "created_at", type: "timestamp", precision: 3 }) createdAt: Date
  @UpdateDateColumn({ name: "updated_at", type: "timestamp", precision: 3 }) updatedAt: Date
  @BeforeInsert() generateId() { if (!this.id) this.id = uuid() }
}

@Entity("webhook_delivery")
@Index("WebhookDelivery_due_idx", ["status", "nextAttemptAt"])
export class WebhookDeliveryEntity {
  @PrimaryColumn("text") id: string
  @Column("text", { name: "subscription_id" }) subscriptionId: string
  @Column("text") event: string
  @Column("jsonb") payload: Record<string, unknown>
  @Column("integer", { default: 0 }) attempt: number
  @Column({ type: "enum", enum: WebhookDeliveryStatus, default: WebhookDeliveryStatus.PENDING }) status: WebhookDeliveryStatus
  @Column("timestamp", { name: "next_attempt_at", precision: 3, nullable: true }) nextAttemptAt: Date | null
  @Column("integer", { name: "response_status", nullable: true }) responseStatus: number | null
  @Column("text", { name: "last_error", nullable: true }) lastError: string | null
  @CreateDateColumn({ name: "created_at", type: "timestamp", precision: 3 }) createdAt: Date
  @UpdateDateColumn({ name: "updated_at", type: "timestamp", precision: 3 }) updatedAt: Date
  @BeforeInsert() generateId() { if (!this.id) this.id = uuid() }
}
