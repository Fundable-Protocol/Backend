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

const currentDir = dirname(fileURLToPath(import.meta.url));
import { CancelAction } from "../../../streams/src/db/entity/CancelAction.js";
import { Stream } from "../../../streams/src/db/entity/Stream.js";
import { WithdrawalAction } from "../../../streams/src/db/entity/WithdrawalAction.js";
import { ClaimAction } from "../../../distributions/src/db/entity/ClaimAction.js";
import { DistributionBatch } from "../../../distributions/src/db/entity/DistributionBatch.js";

const here = dirname(fileURLToPath(import.meta.url));
const { databaseUrl } = loadConfig();

export const AppDataSource = new DataSource({
  type: "postgres",
  url: loadConfig().databaseUrl,
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [IndexedEvent, FailedIndexedEvent, LedgerCursorEntity],
  migrations: [join(currentDir, "migrations", "*.{ts,js}")],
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
