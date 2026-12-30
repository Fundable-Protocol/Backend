import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from "typeorm";

@Entity("api_keys")
@Index("api_keys_prefix_idx", ["prefix"])
@Index("api_keys_user_id_idx", ["userId"])
export class ApiKeyEntity {
  @PrimaryGeneratedColumn("uuid")
  id!: string;

  @Column({ name: "user_id", type: "text" })
  userId!: string;

  @Column({ type: "varchar", length: 100 })
  name!: string;

  @Column({ name: "key_hash", type: "char", length: 64, unique: true, select: false })
  keyHash!: string;

  @Column({ type: "varchar", length: 16 })
  prefix!: string;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  scopes!: string[];

  @Column({ name: "last_used_at", type: "timestamp", precision: 3, nullable: true })
  lastUsedAt!: Date | null;

  @Column({ name: "revoked_at", type: "timestamp", precision: 3, nullable: true })
  revokedAt!: Date | null;

  @CreateDateColumn({ name: "created_at", type: "timestamp", precision: 3 })
  createdAt!: Date;
}
