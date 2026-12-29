import { DataSource } from "typeorm";
import { loadConfig as loadIndexerConfig } from "../config/env.js";

const { databaseUrl } = loadIndexerConfig();
import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { env } from "node:process";
import { DataSource } from "typeorm";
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
 * the validated indexer config in ../config/env.ts; it is read directly here
 * so the TypeORM CLI does not need the full indexer runtime config
 * (port/poll interval) just to run migrations.
 */
export const AppDataSource = new DataSource({
  type: "postgres",
  url: databaseUrl,
  synchronize: false,
  logging: true,
  entities: [`${__dirname}/../entities/*.ts`],
  migrations: [`${__dirname}/../migrations/*.ts`],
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
