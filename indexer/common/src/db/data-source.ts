import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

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
  url: process.env.INDEXER_DATABASE_URL
    ? process.env.INDEXER_DATABASE_URL
    : loadConfig().databaseUrl,
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [IndexedEvent],
  migrations: [join(here, "migrations", "*.{ts,js}")],
});
