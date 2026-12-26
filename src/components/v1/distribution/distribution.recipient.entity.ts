import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from "typeorm"
import { DistributionEntity } from "./distribution.entity"

/** Recipient allocations and verified claim state, populated by trusted writers. */
@Entity("distribution_recipient")
@Check("distribution_recipient_amount_positive", "amount_base_units > 0")
@Check("distribution_recipient_claim_state", "(status = 'unclaimed' AND tx_hash IS NULL) OR (status = 'claimed' AND tx_hash IS NOT NULL AND length(tx_hash) > 0)")
export class DistributionRecipientEntity {
  @PrimaryColumn("text", { name: "distribution_id" })
  distributionId: string

  @ManyToOne(() => DistributionEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "distribution_id" })
  distribution: DistributionEntity

  @PrimaryColumn("text")
  address: string

  @Column("numeric", { name: "amount_base_units", precision: 78, scale: 0 })
  amountBaseUnits: string

  @Column("text", { default: "unclaimed" })
  status: "claimed" | "unclaimed"

  @Column("text", { name: "tx_hash", nullable: true })
  txHash: string | null
}
