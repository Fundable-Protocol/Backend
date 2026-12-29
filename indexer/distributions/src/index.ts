import { readFileSync } from "node:fs";
import { commonPackage } from "@fundable-indexer/common";

export const distributionsSchemaSdl = readFileSync(
  new URL("../schema.graphql", import.meta.url),
  "utf-8",
);

export { ClaimAction } from "./db/entity/ClaimAction.js";
export {
  DistributionBatch,
  DistributionStatus,
} from "./db/entity/DistributionBatch.js";
export {
  DISTRIBUTION_BATCH_STATUSES,
  type DistributionBatchStatus,
  isDistributionBatchStatus,
} from "./db/status.js";

export const distributionsPackage = {
	name: "@fundable-indexer/distributions",
	role: "distribution-indexer",
	common: commonPackage.name,
} as const;

export {
  buildDistributionsDataSourceOptions,
  createDistributionsDataSource,
  distributionsDataSource,
} from "./db/data-source.js";

export interface DistributionsWorkerOptions {
  dataSource: AdvisoryLockDataSource & DestroyableDataSource;
  pollIntervalMs: number;
  runRange: () => Promise<PollResult>;
  poller?: SorobanPoller;
  onLockConflict?: AdvisoryLockConflictMode;
  shutdownTimeoutMs?: number;
  exit?: (code: number) => void;
  logger?: StructuredLogger;
  signalTarget?: Pick<NodeJS.Process, "on" | "off">;
}

export interface RunningDistributionsWorker {
  poller: SorobanPoller;
  advisoryLock: PostgresAdvisoryLock;
  shutdown: GracefulShutdownController;
  uninstallSignals: () => void;
  done: Promise<void>;
}

/**
 * Start the distributions indexer worker with a domain Postgres advisory lock
 * and `SIGTERM`/`SIGINT` graceful shutdown handling.
 */
export async function startDistributionsWorker(
  options: DistributionsWorkerOptions,
): Promise<RunningDistributionsWorker> {
  const log = options.logger ?? defaultLogger;
  const poller = options.poller ?? new SorobanPoller();
  const advisoryLock = new PostgresAdvisoryLock(options.dataSource, {
    domain: "distributions",
    onConflict: options.onLockConflict ?? "wait",
    onLockLost: () => {
      void poller.stop();
    },
    logger: log,
  });

  const shutdown = createGracefulShutdown({
    poller,
    advisoryLock,
    dataSource: options.dataSource,
    ...(options.shutdownTimeoutMs !== undefined ? { timeoutMs: options.shutdownTimeoutMs } : {}),
    ...(options.exit !== undefined ? { exit: options.exit } : {}),
    logger: log,
  });
  const uninstallSignals = shutdown.install(options.signalTarget);

  await advisoryLock.acquire();
  const done = poller.start(options.runRange, options.pollIntervalMs);

  return { poller, advisoryLock, shutdown, uninstallSignals, done };
}

export { ClaimAction } from "./db/entity/ClaimAction.js";
export { DistributionBatch, DistributionStatus } from "./db/entity/DistributionBatch.js";
export { InitialDistributionsSchema1700000000001 } from "./db/migrations/00001_InitialDistributionsSchema.js";

export {
  type CreateBatchInput,
  type DistributionFilters,
  type DistributionListOptions,
  type DistributionPage,
  type DistributionSummary,
  type DistributionPersistence,
  DistributionRepository,
  type RecordClaimInput,
  type SetStatusInput,
} from "./db/repository.js";

export {
  DISTRIBUTION_BATCH_STATUSES,
  type DistributionBatchStatus,
  isDistributionBatchStatus,
} from "./db/status.js";

export * from "./handlers/index.js";
