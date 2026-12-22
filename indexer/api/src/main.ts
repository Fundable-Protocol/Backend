import "reflect-metadata";

import { env } from "node:process";
import { DataSource } from "typeorm";

import { IndexedEvent } from "@fundable-indexer/common";
import { ClaimAction, DistributionBatch } from "@fundable-indexer/distributions";
import { CancelAction, Stream, WithdrawalAction } from "@fundable-indexer/streams";

import { startApiServer } from "./server.js";

const databaseUrl = env.INDEXER_DATABASE_URL;
if (!databaseUrl) {
  throw new Error("INDEXER_DATABASE_URL is required to start the indexer API");
}

const port = Number.parseInt(env.INDEXER_PORT ?? "4000", 10);
if (!Number.isInteger(port) || port < 1) {
  throw new Error("INDEXER_PORT must be a positive integer");
}

const dataSource = new DataSource({
  type: "postgres",
  url: databaseUrl,
  synchronize: false,
  entities: [IndexedEvent, Stream, WithdrawalAction, CancelAction, DistributionBatch, ClaimAction],
});

await dataSource.initialize();
const { url } = await startApiServer({ dataSource, port });
process.stdout.write(`Indexer GraphQL API ready at ${url}\n`);
