import { readFileSync } from "node:fs";
import {
  type AdvisoryLockConflictMode,
  type AdvisoryLockDataSource,
  type DestroyableDataSource,
  type GracefulShutdownController,
  type PollResult,
  PostgresAdvisoryLock,
  SorobanPoller,
  type StructuredLogger,
  commonPackage,
  createGracefulShutdown,
  logger as defaultLogger,
} from "@fundable-indexer/common";

export const streamsSchemaSdl = readFileSync(
  new URL("../schema.graphql", import.meta.url),
  "utf-8",
);

export const streamsPackage = {
  name: "@fundable-indexer/streams",
  role: "payment-stream-indexer",
  common: commonPackage.name,
} as const;

export interface StreamsWorkerOptions {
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

export interface RunningStreamsWorker {
  poller: SorobanPoller;
  advisoryLock: PostgresAdvisoryLock;
  shutdown: GracefulShutdownController;
  uninstallSignals: () => void;
  done: Promise<void>;
}

/**
 * Start the streams indexer worker with a domain Postgres advisory lock
 * and `SIGTERM`/`SIGINT` graceful shutdown handling.
 */
export async function startStreamsWorker(
  options: StreamsWorkerOptions,
): Promise<RunningStreamsWorker> {
  const log = options.logger ?? defaultLogger;
  const poller = options.poller ?? new SorobanPoller();
  const advisoryLock = new PostgresAdvisoryLock(options.dataSource, {
    domain: "streams",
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

export { CancelAction } from "./db/entity/CancelAction.js";
export { Stream } from "./db/entity/Stream.js";
export { WithdrawalAction } from "./db/entity/WithdrawalAction.js";
export {
  type CreateStreamInput,
  DEFAULT_PAGE_SIZE,
  type EventIdentity,
  type EventTransactionResult,
  type FundStreamInput,
  type ListStreamsFilter,
  MAX_PAGE_SIZE,
  type Page,
  type RecordCancelInput,
  type RecordWithdrawalInput,
  STREAM_STATUS_SQL,
  type StreamPartyFilter,
  type StreamPersistence,
  StreamRepository,
  type StreamUnitOfWork,
  type TokenTvl,
} from "./db/repository.js";
export {
  type IntegerLike,
  STREAM_STATUSES,
  type StreamBalanceProjection,
  type StreamProjectionInput,
  type StreamStatus,
  type TokenBalanceSummary,
  deriveStreamStatus,
  projectStreamBalance,
  summarizeByToken,
  toBigInt,
  vestedAmountAt,
} from "./db/projection.js";
export * from "./handlers/index.js";
