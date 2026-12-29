import type { MigrationInterface, QueryRunner } from "typeorm"

/**
 * Adds explicit Stellar network values without changing existing EVM network values.
 * The enum type name is resolved dynamically from the Distribution.network column because
 * TypeORM's naming strategy can vary and the schema may share a single `network` enum.
 */
export class AddStellarDistributionNetworks1766350000000 implements MigrationInterface {
  name = "AddStellarDistributionNetworks1766350000000"
  transaction = false

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      DECLARE
        network_enum_name text;
      BEGIN
        SELECT t.typname
          INTO network_enum_name
          FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_type t ON t.oid = a.atttypid
          WHERE c.relname = 'Distribution'
            AND a.attname = 'network'
          LIMIT 1;

        IF network_enum_name IS NULL THEN
          SELECT t.typname
            INTO network_enum_name
            FROM pg_type t
            JOIN pg_enum e ON e.enumtypid = t.oid
            WHERE t.typname = 'network'
            LIMIT 1;
        END IF;

        IF network_enum_name IS NOT NULL THEN
          EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', network_enum_name, 'stellar_mainnet');
          EXECUTE format('ALTER TYPE %I ADD VALUE IF NOT EXISTS %L', network_enum_name, 'stellar_testnet');
        END IF;
      END $$;
    `)
  }

  async down(): Promise<void> {
    // PostgreSQL does not support removing enum values safely. Keep the values on rollback.
  }
}
