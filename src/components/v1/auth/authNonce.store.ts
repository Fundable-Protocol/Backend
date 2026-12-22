import { LessThan, type Repository } from 'typeorm';

import AuthNonceEntity from './authNonce.entity';
import type { WalletNonceRecord, WalletNonceStore } from './auth.service';

// Expired challenges are kept briefly for debugging, then purged on write.
const PURGE_AFTER_MS = 60 * 60 * 1000;

export class TypeOrmWalletNonceStore implements WalletNonceStore {
    constructor(private readonly repository: Repository<AuthNonceEntity>) {}

    async create(record: WalletNonceRecord): Promise<void> {
        await this.repository.save(
            this.repository.create({ ...record, usedAt: null })
        );

        await this.repository
            .delete({
                expiresAt: LessThan(new Date(Date.now() - PURGE_AFTER_MS)),
            })
            .catch(() => undefined);
    }

    async consume(
        nonce: string,
        address: string,
        now: Date
    ): Promise<WalletNonceRecord | null> {
        // Single conditional UPDATE: only one concurrent caller can flip
        // used_at from NULL, so a challenge cannot be replayed.
        const result = await this.repository
            .createQueryBuilder()
            .update(AuthNonceEntity)
            .set({ usedAt: now })
            .where(
                'nonce = :nonce AND address = :address AND used_at IS NULL AND expires_at > :now',
                { nonce, address, now }
            )
            .execute();

        if ((result.affected ?? 0) === 0) return null;

        const row = await this.repository.findOne({ where: { nonce } });
        return row
            ? {
                  nonce: row.nonce,
                  address: row.address,
                  message: row.message,
                  expiresAt: row.expiresAt,
              }
            : null;
    }
}
