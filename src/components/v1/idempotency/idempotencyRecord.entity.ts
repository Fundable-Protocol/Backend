import { randomUUID } from 'crypto';
import {
    BeforeInsert,
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryColumn,
} from 'typeorm';

@Entity('idempotency_records')
@Index('idempotency_records_scope_idx', ['key', 'userId', 'method', 'path'], {
    unique: true,
})
@Index('idempotency_records_expires_at_idx', ['expiresAt'])
export class IdempotencyRecord {
    @PrimaryColumn('text')
    id: string;

    @Column('text', { nullable: false })
    key: string;

    @Column('text', { name: 'user_id', nullable: false })
    userId: string;

    @Column('text', { nullable: false })
    method: string;

    @Column('text', { nullable: false })
    path: string;

    @Column('text', { name: 'request_hash', nullable: false })
    requestHash: string;

    @Column('int', { name: 'status_code', nullable: true })
    statusCode: number | null;

    @Column('jsonb', { name: 'response_body', nullable: true })
    responseBody: unknown;

    @Column('timestamp', { name: 'expires_at', precision: 3, nullable: false })
    expiresAt: Date;

    @CreateDateColumn({
        name: 'created_at',
        type: 'timestamp',
        precision: 3,
        default: () => 'CURRENT_TIMESTAMP',
    })
    createdAt: Date;

    @BeforeInsert()
    ensureId() {
        if (!this.id) this.id = randomUUID();
    }
}

export default IdempotencyRecord;
