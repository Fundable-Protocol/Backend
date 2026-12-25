import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { FailedIndexedEvent } from "./entity/FailedIndexedEvent.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";
import { LedgerCursorEntity } from "./entity/LedgerCursor.js";

const currentDir = dirname(fileURLToPath(import.meta.url));

export const AppDataSource = new DataSource({
  type: "postgres",
  url: loadConfig().databaseUrl,
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [IndexedEvent, FailedIndexedEvent, LedgerCursorEntity],
  migrations: [join(currentDir, "migrations", "*.{ts,js}")],
});
