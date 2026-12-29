import { join } from "node:path";
import { env } from "node:process";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";

const here = dirname(fileURLToPath(import.meta.url));
import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { FailedIndexedEvent } from "./entity/FailedIndexedEvent.js";
import { IndexedEvent } from "./entity/IndexedEvent.js";
import { LedgerCursorEntity } from "./entity/LedgerCursor.js";
import { CancelAction } from "../../../streams/src/db/entity/CancelAction.js";
import { Stream } from "../../../streams/src/db/entity/Stream.js";
import { WithdrawalAction } from "../../../streams/src/db/entity/WithdrawalAction.js";
import { ClaimAction } from "../../../distributions/src/db/entity/ClaimAction.js";
import { DistributionBatch } from "../../../distributions/src/db/entity/DistributionBatch.js";

const here = dirname(fileURLToPath(import.meta.url));
const { databaseUrl } = loadConfig();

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
  url: process.env.INDEXER_DATABASE_URL ?? loadConfig().databaseUrl,
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [IndexedEvent],
  migrations: [join(here, "migrations", "*.{ts,js}")],
  url: env.INDEXER_DATABASE_URL ?? "",
  synchronize: false,
  logging: true,
  entities: [join(__dirname, "../entities/*.ts")],
  migrations: [join(__dirname, "../migrations/*.ts")],
  ...(process.env.INDEXER_DATABASE_URL ? { url: process.env.INDEXER_DATABASE_URL } : {}),
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [
    IndexedEvent,
    LedgerCursorEntity,
    FailedIndexedEvent,
    Stream,
    WithdrawalAction,
    CancelAction,
    DistributionBatch,
    ClaimAction,
  ],
  migrations: [
    join(here, "migrations", "*.{ts,js}"),
    join(here, "..", "..", "..", "streams", "src", "db", "migrations", "*.{ts,js}"),
    join(
      here,
      "..",
      "..",
      "..",
      "distributions",
      "src",
      "db",
      "migrations",
      "*.{ts,js}",
    ),
  ],
});
