import 'reflect-metadata';
import { DataSource } from 'typeorm';

import appConfigs from '..';
import logger from '../../utils/logger';
import { resolveDatabaseSslOptions } from './database-ssl';
import PlatformEntity from '../../components/v1/platform/platformEntities/platform.entity';

import {
    PermissionEntity,
    RoleEntity,
} from '../../components/v1/platform/platformEntities/permission.entity';
import WalletEntity from '../../components/v1/wallet/wallet.entity';
import DistributionEntity from '../../components/v1/distribution/distribution.entity';
import { DistributionRecipientEntity } from '../../components/v1/distribution/distribution.recipient.entity';
import FeeConfigEntity from '../../components/v1/feeConfig/feeConfig.entity';
import UserEntity from '../../components/v1/user/user.entity';
import CampaignEntity from '../../components/v1/campaign/campaign.entity';
import AuditLogEntity from '../../components/v1/audit/auditLog.entity';
import DonationEntity from '../../components/v1/Donation/donation.entity';
import { ApiKeyEntity } from '../../components/v1/apiKey/apiKey.entity';
import IdempotencyRecord from '../../components/v1/idempotency/idempotencyRecord.entity';
import { WebhookDeliveryEntity, WebhookSubscriptionEntity } from '../../components/v1/webhooks/webhook.entity';

const { dbConfigs } = appConfigs;

const missingDbConfigKeys = [
    ['DATABASE_HOST', dbConfigs.DATABASE_HOST],
    ['DATABASE_PORT', dbConfigs.DATABASE_PORT],
    ['DATABASE_USERNAME', dbConfigs.DATABASE_USERNAME],
    ['DATABASE_PASSWORD', dbConfigs.DATABASE_PASSWORD],
    ['DATABASE_NAME', dbConfigs.DATABASE_NAME],
]
    .filter(([, value]) => !value)
    .map(([key]) => key);

if (missingDbConfigKeys.length) {
    throw new Error(
        `Missing required database env vars: ${missingDbConfigKeys.join(', ')}`
    );
}

const databasePort = Number(dbConfigs.DATABASE_PORT ?? 5432);

const databaseSslOptions = resolveDatabaseSslOptions();

const AppDataSource = new DataSource({
    host: dbConfigs.DATABASE_HOST,
    port: Number.isNaN(databasePort) ? 5432 : databasePort,
    username: dbConfigs.DATABASE_USERNAME,
    password: String(dbConfigs.DATABASE_PASSWORD ?? ''),
    database: dbConfigs.DATABASE_NAME,
    type: 'postgres',
    connectTimeoutMS: 5000,
    synchronize: false,
    logging: appConfigs.isDev || appConfigs.isLocalDev || appConfigs.isTestMode,
    entities: [
        RoleEntity,
        PlatformEntity,
        PermissionEntity,
        WalletEntity,
        DistributionEntity,
        DistributionRecipientEntity,
        FeeConfigEntity,
        UserEntity,
        CampaignEntity,
        AuditLogEntity,
        DonationEntity,
        ApiKeyEntity,
        IdempotencyRecord,
        WebhookSubscriptionEntity,
        WebhookDeliveryEntity,
    ],
    migrations: ['src/migrations/*.js'],
    // SSL is resolved from DATABASE_SSL / DATABASE_SSL_CA /
    // DATABASE_SSL_REJECT_UNAUTHORIZED; certificates are validated by
    // default in production/staging. See database-ssl.ts.
    ...(databaseSslOptions ? { ssl: databaseSslOptions } : {}),
});

export interface DatabaseHealthResult {
    healthy: boolean;
    latencyMs?: number;
    error?: string;
}

export const checkDatabaseHealth = async (): Promise<DatabaseHealthResult> => {
    if (!AppDataSource.isInitialized) {
        return { healthy: false, error: 'Database connection is not initialized' };
    }

    const startedAt = Date.now();

    try {
        await AppDataSource.query('SELECT 1');
        return { healthy: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
        return {
            healthy: false,
            latencyMs: Date.now() - startedAt,
            error: error instanceof Error ? error.message : String(error),
        };
    }
};

export const resetDatabase = async () => {
    try {
        await AppDataSource.initialize();

        const queryRunner = AppDataSource.createQueryRunner();

        logger.info('Dropping all tables...');
        await queryRunner.clearDatabase();
        logger.info('All tables dropped. Database reset successfully!');
    } catch (error) {
        logger.error('Error resetting the database:', { error: String(error) });
    } finally {
        await AppDataSource.destroy();
    }
};

export default AppDataSource;
