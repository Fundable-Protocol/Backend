/**
 * Development database seeder.
 *
 * Creates deterministic sample data (users, linked wallets, default
 * roles/permissions, FeeConfig entries, campaigns, donations and
 * distributions) so contributors do not have to insert rows by hand when
 * testing locally.
 *
 * Idempotent: every insert uses a deterministic id/unique key with
 * ON CONFLICT DO NOTHING (or WHERE NOT EXISTS where there is no unique
 * constraint), so running it twice succeeds without duplicate key errors.
 *
 * Guarded: refuses to run when NODE_ENV === 'production' and exits safely
 * without modifying any data. The guard runs before any database
 * connection is opened.
 *
 * Run it with: bun run db:seed
 *
 * Note: this module deliberately avoids importing the app logger/entities.
 * At the time of writing those transitively import the runtime config,
 * which exits the process when env vars are missing -- that would break
 * both the production guard and the unit test for it. Seeding therefore
 * uses parameterized SQL against the migrated table/column names.
 */

export const isProduction = (env: NodeJS.ProcessEnv = process.env): boolean =>
    env.NODE_ENV === 'production';

export interface SeedResult {
    seeded: boolean;
    reason?: string;
}

export interface SeedQueryable {
    query: (_sql: string, _parameters?: unknown[]) => Promise<unknown>;
}

const log = (message: string): void => {
    process.stderr.write(`[db:seed] ${message}\n`);
};

const SEED_TOKEN = {
    address: '0xseedtoken0000000000000000000000000000001',
    symbol: 'SEED',
    decimals: 18,
};

const STATEMENTS: { sql: string; parameters: unknown[] }[] = [
    // Sample users.
    {
        sql: `INSERT INTO "User" ("id", "username", "email", "campaign_count")
              VALUES ($1, $2, $3, $4) ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-user-admin',
            'seed-admin',
            'admin@seed.fundable.local',
            1,
        ],
    },
    {
        sql: `INSERT INTO "User" ("id", "username", "email", "campaign_count")
              VALUES ($1, $2, $3, $4) ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-user-donor',
            'seed-donor',
            'donor@seed.fundable.local',
            0,
        ],
    },
    // Linked wallets (one per sample user).
    {
        sql: `INSERT INTO "wallet" ("id", "address", "network", "chain_id", "chain_name", "balance")
              VALUES ($1, $2, 'testnet', $3, $4, $5) ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-wallet-admin',
            '0xseed000000000000000000000000000000000001',
            'seed-testnet',
            'Seed Testnet',
            '1000',
        ],
    },
    {
        sql: `INSERT INTO "wallet" ("id", "address", "network", "chain_id", "chain_name", "balance")
              VALUES ($1, $2, 'testnet', $3, $4, $5) ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-wallet-donor',
            '0xseed000000000000000000000000000000000002',
            'seed-testnet',
            'Seed Testnet',
            '500',
        ],
    },
    // FeeConfig entry.
    {
        sql: `INSERT INTO "FeeConfig" ("id", "network", "chain_id", "chain_name", "amount")
              VALUES ($1, 'testnet', $2, $3, $4) ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-fee-config-testnet',
            'seed-testnet',
            'Seed Testnet',
            '0.01',
        ],
    },
    // Sample campaign owned by the admin user.
    {
        sql: `INSERT INTO "campaigns" ("campaign_id", "user_id", "campaign_ref", "target_amount", "donation_token", "title", "transaction_hash")
              VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT ("campaign_id") DO NOTHING`,
        parameters: [
            'seed-campaign-1',
            'seed-user-admin',
            'seed-campaign-ref-1',
            '10000',
            SEED_TOKEN.address,
            'Seed Campaign',
            '0xseedcampaigntx00000000000000000000000001',
        ],
    },
    // Sample confirmed donation from the donor user.
    {
        sql: `INSERT INTO "donations" ("id", "campaign_id", "campaign_ref", "campaign_title", "donor_id", "donor_address", "donor_name", "transaction_hash", "amount", "usd_amount", "token_address", "token_symbol", "token_decimals", "status", "network")
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'confirmed', 'testnet')
              ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-donation-1',
            'seed-campaign-1',
            'seed-campaign-ref-1',
            'Seed Campaign',
            'seed-user-donor',
            '0xseed000000000000000000000000000000000002',
            'seed-donor',
            '0xseeddonationtx00000000000000000000000001',
            '25',
            '25',
            SEED_TOKEN.address,
            SEED_TOKEN.symbol,
            SEED_TOKEN.decimals,
        ],
    },
    // Sample completed distribution to the donor wallet.
    {
        sql: `INSERT INTO "Distribution" ("id", "user_address", "transaction_hash", "token_address", "token_symbol", "token_decimals", "total_amount", "fee_amount", "usd_rate", "total_usd_amount", "total_recipients", "distribution_type", "chain_name", "status", "network", "metadata")
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'payment', $12, 'completed', 'testnet', $13::jsonb)
              ON CONFLICT ("id") DO NOTHING`,
        parameters: [
            'seed-distribution-1',
            '0xseed000000000000000000000000000000000002',
            '0xseeddistributiontx0000000000000000000001',
            SEED_TOKEN.address,
            SEED_TOKEN.symbol,
            SEED_TOKEN.decimals,
            '10',
            '0.01',
            '1',
            '10',
            1,
            'Seed Testnet',
            JSON.stringify({ seed: true }),
        ],
    },
];

// Default roles/permissions. These tables have no migration in this
// snapshot, so seeding them is best-effort: skipped with a warning when
// the tables do not exist yet.
const ROLE_STATEMENTS: { sql: string; parameters: unknown[] }[] = [
    {
        sql: `INSERT INTO "permissions" ("name", "values")
              VALUES ($1, $2::jsonb) ON CONFLICT ("name") DO NOTHING`,
        parameters: [
            'seed:default',
            JSON.stringify([
                { value: 'campaign:create', description: 'Create campaigns' },
                { value: 'campaign:donate', description: 'Donate to campaigns' },
            ]),
        ],
    },
    {
        sql: `INSERT INTO "roles" ("name", "userType", "permissions")
              SELECT $1, $2, $3::jsonb
              WHERE NOT EXISTS (SELECT 1 FROM "roles" WHERE "name" = $1)`,
        parameters: ['seed-admin', 'platform-user', JSON.stringify([])],
    },
    {
        sql: `INSERT INTO "roles" ("name", "userType", "permissions")
              SELECT $1, $2, $3::jsonb
              WHERE NOT EXISTS (SELECT 1 FROM "roles" WHERE "name" = $1)`,
        parameters: ['seed-donor', 'organization-user', JSON.stringify([])],
    },
];

export const seedDatabase = async (
    db: SeedQueryable,
    env: NodeJS.ProcessEnv = process.env
): Promise<SeedResult> => {
    if (isProduction(env)) {
        log('Refusing to seed: NODE_ENV is production. No data was modified.');
        return { seeded: false, reason: 'production' };
    }

    for (const statement of STATEMENTS) {
        await db.query(statement.sql, statement.parameters);
    }

    try {
        for (const statement of ROLE_STATEMENTS) {
            await db.query(statement.sql, statement.parameters);
        }
    } catch (error) {
        log(
            `Skipped roles/permissions seed (tables may not exist yet): ${
                error instanceof Error ? error.message : String(error)
            }`
        );
    }

    log('Development database seeding complete (idempotent).');
    return { seeded: true };
};

/**
 * Entry point used by `bun run db:seed`.
 *
 * The production guard runs before any connection is opened, so a
 * production run exits safely without modifying the database (and
 * without requiring database env vars to be present).
 */
const initiateSeeding = async (
    env: NodeJS.ProcessEnv = process.env
): Promise<SeedResult> => {
    if (isProduction(env)) {
        log('Refusing to seed: NODE_ENV is production. No data was modified.');
        return { seeded: false, reason: 'production' };
    }

    const { DataSource } = await import('typeorm');
    const dataSource = new DataSource({
        type: 'postgres',
        ...(env.DATABASE_URL
            ? { url: env.DATABASE_URL }
            : {
                  host: env.DATABASE_HOST,
                  port: Number(env.DATABASE_PORT ?? 5432),
                  username: env.DATABASE_USERNAME,
                  password: env.DATABASE_PASSWORD,
                  database: env.DATABASE_NAME,
              }),
        synchronize: false,
        logging: false,
    });

    await dataSource.initialize();
    try {
        return await seedDatabase(dataSource, env);
    } finally {
        if (dataSource.isInitialized) {
            await dataSource.destroy();
        }
    }
};

const isDirectRun =
    typeof process !== 'undefined' &&
    typeof process.argv[1] === 'string' &&
    /seeder\.(ts|js|mts|mjs)$/.test(process.argv[1]);

if (isDirectRun) {
    initiateSeeding()
        .then((result) => {
            process.exit(
                result.seeded || result.reason === 'production' ? 0 : 1
            );
        })
        .catch((error: unknown) => {
            log(
                `Development database seeding failed: ${
                    error instanceof Error ? error.message : String(error)
                }`
            );
            process.exit(1);
        });
}

export default initiateSeeding;
