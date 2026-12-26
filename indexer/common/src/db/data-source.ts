import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
import { loadConfig } from "../config/env.js";
import { IndexedEvent } from "../entities/indexed-event.entity.js";
import { Stream } from "../../../streams/src/entities/stream.entity.js";
import { WithdrawalAction } from "../../../streams/src/entities/withdrawal-action.entity.js";
import { CancelAction } from "../../../streams/src/entities/cancel-action.entity.js";
import { DistributionBatch } from "../../../distributions/src/entities/distribution-batch.entity.js";
import { ClaimAction } from "../../../distributions/src/entities/claim-action.entity.js";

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
  url: process.env.INDEXER_DATABASE_URL
    ? process.env.INDEXER_DATABASE_URL
    : loadConfig().databaseUrl,
  synchronize: false,
  logging: process.env.INDEXER_LOG_LEVEL === "debug",
  entities: [IndexedEvent],
  migrations: [join(here, "migrations", "*.{ts,js}")],
  entities: [join(currentDir, "entity", "*.{ts,js}")],
  migrations: [join(currentDir, "migrations", "*.{ts,js}")],
  url: loadConfig().databaseUrl,
  synchronize: false,
  logging: true,
  entities: [
    IndexedEvent,
    Stream,
    WithdrawalAction,
    CancelAction,
    DistributionBatch,
    ClaimAction,
  ],
  migrations: [
    join(here, "migrations", "*.{ts,js}"),
    join(here, "..", "..", "..", "streams", "src", "migrations", "*.{ts,js}"),
    join(here, "..", "..", "..", "distributions", "src", "migrations", "*.{ts,js}"),
  ],
});
