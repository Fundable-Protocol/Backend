import { DataSource } from "typeorm";
import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

const here = dirname(fileURLToPath(import.meta.url));

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * TypeORM data source for the indexer workspace.
 *
 * The migration scripts run this file through Bun (which transpiles the
 * TypeScript sources directly), so no ts-node/tsconfig-paths runner is
 * required. The connection string comes from INDEXER_DATABASE_URL, matching
 * the validated indexer config in ../config/env.ts; it is read directly here
 * so the TypeORM CLI does not need the full indexer runtime config
 * (port/poll interval) just to run migrations.
 */
export const AppDataSource = new DataSource({
  type: "postgres",
  url: process.env.INDEXER_DATABASE_URL ?? "",
  synchronize: false,
  logging: true,
  entities: [`${__dirname}/../entities/*.ts`],
  migrations: [`${__dirname}/../migrations/*.ts`],
  ...(process.env.INDEXER_DATABASE_URL ? { url: process.env.INDEXER_DATABASE_URL } : {}),
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [join(currentDir, "entity", "*.{ts,js}")],
  migrations: [join(currentDir, "migrations", "*.{ts,js}")],
  url: loadConfig().databaseUrl,
  synchronize: false,
  logging: true,
  entities: [IndexedEvent],
  migrations: [join(here, "migrations", "*.{ts,js}")],
});
