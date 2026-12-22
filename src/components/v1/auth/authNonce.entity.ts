import { Entity, Column, PrimaryColumn, CreateDateColumn, Index } from 'typeorm';

@Entity('auth_nonces')
@Index('auth_nonces_address_idx', ['address'])
@Index('auth_nonces_expires_at_idx', ['expiresAt'])
export class AuthNonceEntity {
    @PrimaryColumn('text')
    nonce: string;

    @Column('text', { nullable: false })
    address: string;

    @Column('text', { nullable: false })
    message: string;

    @Column('timestamp', { name: 'expires_at', precision: 3, nullable: false })
    expiresAt: Date;

    @Column('timestamp', { name: 'used_at', precision: 3, nullable: true })
    usedAt: Date | null;

    @CreateDateColumn({
        name: 'created_at',
        type: 'timestamp',
        precision: 3,
        default: () => 'CURRENT_TIMESTAMP',
    })
    createdAt: Date;
}

export default AuthNonceEntity;
