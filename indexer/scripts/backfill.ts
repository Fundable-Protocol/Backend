import "reflect-metadata";
import { DataSource } from "typeorm";
import { fetchLedgerEvents } from "../common/src/backfill/rpc.js";
import { parseBackfillArgs, runBackfill } from "../common/src/backfill/runner.js";
import { IndexedEvent } from "../common/src/db/entity/IndexedEvent.js";
import { EventRepository } from "../common/src/db/repository.js";
import type { EventHandler, SorobanEventInput } from "../common/src/handlers/types.js";
import { ClaimAction } from "../distributions/src/db/entity/ClaimAction.js";
import { DistributionBatch } from "../distributions/src/db/entity/DistributionBatch.js";
import { DistributionRepository } from "../distributions/src/db/repository.js";
import { createDistributionCreatedHandler } from "../distributions/src/handlers/distribution-created.handler.js";
import {
  createDistributionPausedHandler,
  createDistributionResumedHandler,
} from "../distributions/src/handlers/distribution-pause.handler.js";
import { createTokensClaimedHandler } from "../distributions/src/handlers/tokens-claimed.handler.js";
import { CancelAction } from "../streams/src/db/entity/CancelAction.js";
import { Stream } from "../streams/src/db/entity/Stream.js";
import { WithdrawalAction } from "../streams/src/db/entity/WithdrawalAction.js";
import { StreamRepository } from "../streams/src/db/repository.js";
import { createStreamCancelHandler } from "../streams/src/handlers/stream-cancel.handler.js";
import { createStreamCreatedHandler } from "../streams/src/handlers/stream-created.handler.js";
import { createStreamFundedHandler } from "../streams/src/handlers/stream-funded.handler.js";
import { createStreamWithdrawalHandler } from "../streams/src/handlers/stream-withdrawal.handler.js";

async function main() {
  const options = parseBackfillArgs(process.argv.slice(2));
  const rpcUrl = process.env.SOROBAN_RPC_URL;
  const databaseUrl = process.env.INDEXER_DATABASE_URL;
  const idsKey =
    options.domain === "streams" ? "STREAMS_CONTRACT_IDS" : "DISTRIBUTIONS_CONTRACT_IDS";
  const contractIds = [
    ...new Set(
      (process.env[idsKey] ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (!rpcUrl || !databaseUrl || !contractIds.length) {
    throw new Error(`Set SOROBAN_RPC_URL, INDEXER_DATABASE_URL and ${idsKey}`);
  }

  const source = new DataSource({
    type: "postgres",
    url: databaseUrl,
    synchronize: false,
    entities: [
      IndexedEvent,
      Stream,
      WithdrawalAction,
      CancelAction,
      DistributionBatch,
      ClaimAction,
    ],
  });
  await source.initialize();
  const events = new EventRepository(source);
  let handlers: Record<string, EventHandler>;
  if (options.domain === "streams") {
    const deps = { streams: new StreamRepository(source), events };
    handlers = {
      stream_created: createStreamCreatedHandler(deps),
      stream_funded: createStreamFundedHandler(deps),
      stream_withdrawal: createStreamWithdrawalHandler(deps),
      stream_cancel: createStreamCancelHandler(deps),
    };
  } else {
    const deps = { distributions: new DistributionRepository(source), events };
    handlers = {
      distribution_created: createDistributionCreatedHandler(deps),
      tokens_claimed: createTokensClaimedHandler(deps),
      distribution_paused: createDistributionPausedHandler(deps),
      distribution_resumed: createDistributionResumedHandler(deps),
    };
  }

  try {
    await runBackfill(options, {
      fetchEvents: (from, to) => fetchLedgerEvents(rpcUrl, contractIds, from, to),
      processEvent: async (event: SorobanEventInput) => {
        const topic = event.topic.find((name) => Object.hasOwn(handlers, name));
        if (!topic) return;
        const result = await handlers[topic]?.(event);
        if (!result || !result.ok) throw new Error(result?.error ?? `No handler for ${topic}`);
      },
      onBatch: (ledger) => console.info(`Backfill processed through ledger ${ledger}`),
    });
  } finally {
    await source.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
