import {
    BeforeInsert,
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryColumn,
} from 'typeorm';

import { uuid } from '../../../utils';

export type AuthTokenType = 'password_reset' | 'email_verification';

@Entity('auth_tokens')
@Index('auth_tokens_token_hash_key', ['tokenHash'], { unique: true })
@Index('auth_tokens_user_type_used_idx', ['userId', 'tokenType', 'usedAt'])
export class AuthTokenEntity {
    @PrimaryColumn('text')
    id: string;

    @Column('text', { name: 'user_id' })
    userId: string;

    @Column('varchar', { name: 'token_type', length: 32 })
    tokenType: AuthTokenType;

    @Column('char', { name: 'token_hash', length: 64 })
    tokenHash: string;

    @CreateDateColumn({
        name: 'created_at',
        type: 'timestamp',
        precision: 3,
    })
    createdAt: Date;

    @Column('timestamp', { name: 'expires_at', precision: 3 })
    expiresAt: Date;

    @Column('timestamp', {
        name: 'used_at',
        precision: 3,
        nullable: true,
    })
    usedAt: Date | null;

    @BeforeInsert()
    generateId() {
        if (!this.id) {
            this.id = uuid();
        }
    }
}

export default AuthTokenEntity;
