import { DataSource } from "typeorm";
import { loadConfig as loadIndexerConfig } from "../config/env.js";

const { databaseUrl } = loadIndexerConfig();
import "reflect-metadata";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataSource } from "typeorm";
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
  url: databaseUrl,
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
