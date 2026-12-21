import type { MigrationInterface, QueryRunner } from "typeorm"

/**
 * Adds explicit Stellar network values without changing existing EVM network values.
 * The enum type name is resolved dynamically because TypeORM's naming strategy can vary.
 */
export class AddStellarDistributionNetworks1766350000000 implements MigrationInterface {
  name = "AddStellarDistributionNetworks1766350000000"

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        network_enum_name text;
      BEGIN
        SELECT t.typname
          INTO network_enum_name
          FROM pg_type t
          JOIN pg_enum e ON e.enumtypid = t.oid
          WHERE t.typname IN ('enum_Distribution_network', 'Distribution_network_enum')
          LIMIT 1;

        IF network_enum_name IS NULL THEN
          RAISE EXCEPTION 'Could not find the Distribution network enum type';
        END IF;

        EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', network_enum_name, 'stellar_mainnet');
        EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', network_enum_name, 'stellar_testnet');
      END $$;
    `)
  }

  async down(): Promise<void> {
    // PostgreSQL does not support removing enum values safely. Keep the values on rollback.
  }
}
