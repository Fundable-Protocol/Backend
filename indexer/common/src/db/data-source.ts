import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * TypeORM data source for the indexer workspace.
 *
 * The migration scripts run this file through Bun (which transpiles the
 * TypeScript sources directly), so no ts-node/tsconfig-paths runner is
 * required. The connection string comes from INDEXER_DATABASE_URL, matching
 * the validated indexer config in ../config/env.ts.
 */
export const AppDataSource = new DataSource({
  type: "postgres",
  ...(process.env.INDEXER_DATABASE_URL ? { url: process.env.INDEXER_DATABASE_URL } : {}),
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [
    join(here, "entity", "*.{ts,js}"),
    join(here, "..", "..", "..", "streams", "src", "db", "entity", "*.{ts,js}"),
    join(here, "..", "..", "..", "distributions", "src", "db", "entity", "*.{ts,js}"),
  ],
  migrations: [
    join(here, "migrations", "*.{ts,js}"),
    join(here, "..", "..", "..", "streams", "src", "db", "migrations", "*.{ts,js}"),
    join(here, "..", "..", "..", "distributions", "src", "db", "migrations", "*.{ts,js}"),
  ],
});
