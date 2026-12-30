import "reflect-metadata";
import { dirname, join } from "node:path";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";

const here = dirname(fileURLToPath(import.meta.url));
const packagesDir = join(here, "..", "..", "..");

/**
 * TypeORM data source for the indexer workspace.
 *
 * The migration scripts run this file through Bun (which transpiles the
 * TypeScript sources directly), so no ts-node/tsconfig-paths runner is
 * required. The connection string comes from INDEXER_DATABASE_URL; it is read
 * directly here so the TypeORM CLI does not need the full indexer runtime
 * config (port/poll interval) just to run migrations.
 */
export const AppDataSource = new DataSource({
  type: "postgres",
  url: env.INDEXER_DATABASE_URL ?? "",
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [
    join(here, "entity", "*.{ts,js}"),
    join(packagesDir, "streams", "src", "db", "entity", "*.{ts,js}"),
    join(packagesDir, "distributions", "src", "db", "entity", "*.{ts,js}"),
  ],
  migrations: [
    join(here, "migrations", "*.{ts,js}"),
    join(packagesDir, "streams", "src", "db", "migrations", "*.{ts,js}"),
    join(packagesDir, "distributions", "src", "db", "migrations", "*.{ts,js}"),
  ],
});
