import "reflect-metadata";
import { DataSource, type DataSourceOptions } from "typeorm";
import { ClaimAction } from "./entity/ClaimAction.js";
import { DistributionBatch } from "./entity/DistributionBatch.js";
import { InitialDistributionsSchema1700000000001 } from "./migrations/00001_InitialDistributionsSchema.js";

/**
 * Builds TypeORM Postgres connection options for the distributions indexer.
 *
 * Uses `INDEXER_DATABASE_URL` when provided; otherwise falls back to the
 * individual `INDEXER_DATABASE_*` settings documented in `.env.example`.
 */
export function buildDistributionsDataSourceOptions(
  env: NodeJS.ProcessEnv = process.env,
): DataSourceOptions {
  const databaseUrl = env.INDEXER_DATABASE_URL?.trim();
  const sslEnabled = env.INDEXER_DATABASE_SSL?.trim().toLowerCase() === "true";

  const baseOptions = {
    type: "postgres" as const,
    synchronize: false,
    logging: false,
    entities: [DistributionBatch, ClaimAction],
    migrations: [InitialDistributionsSchema1700000000001],
    ...(sslEnabled ? { ssl: { rejectUnauthorized: false } } : {}),
  };

  if (databaseUrl) {
    return {
      ...baseOptions,
      url: databaseUrl,
    };
  }

  const parsedPort = Number.parseInt(env.INDEXER_DATABASE_PORT ?? "5432", 10);

  return {
    ...baseOptions,
    host: env.INDEXER_DATABASE_HOST?.trim() || "localhost",
    port: Number.isNaN(parsedPort) ? 5432 : parsedPort,
    username: env.INDEXER_DATABASE_USERNAME?.trim() || "postgres",
    password: env.INDEXER_DATABASE_PASSWORD ?? "postgres",
    database: env.INDEXER_DATABASE_NAME?.trim() || "fundable_indexer",
  };
}

export function createDistributionsDataSource(env: NodeJS.ProcessEnv = process.env): DataSource {
  return new DataSource(buildDistributionsDataSourceOptions(env));
}

export const distributionsDataSource = createDistributionsDataSource();
