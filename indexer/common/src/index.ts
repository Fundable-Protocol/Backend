export const commonPackage = {
  name: "@fundable-indexer/common",
  role: "shared-infrastructure",
} as const;

export {
  ConfigValidationError,
  DEFAULT_INDEXER_PORT,
  DEFAULT_SOROBAN_RPC_URL,
  DEFAULT_STELLAR_NETWORK_PASSPHRASE,
  config,
  loadConfig,
  loadIndexerConfig,
  type IndexerConfig,
} from "./config/index.js";
export { FailedIndexedEvent } from "./db/entity/FailedIndexedEvent.js";
export { IndexedEvent } from "./db/entity/IndexedEvent.js";
export { LedgerCursorEntity } from "./db/entity/LedgerCursor.js";
export { CursorRepository, type CursorRecord } from "./db/cursor-repository.js";
export {
  EventRepository,
  type FailedEventIdentity,
  type FailedEventInput,
} from "./db/repository.js";
export {
  checkRpcHealth,
  createSorobanClient,
  fetchContractEvents,
  getLatestLedgerSequence,
  sorobanClient,
  type FetchContractEventsOptions,
  type FetchContractEventsResult,
  type RpcHealthStatus,
  type SorobanRpcClientLike,
} from "./rpc/client.js";
export {
  AdvisoryLockNotAcquiredError,
  DOMAIN_ADVISORY_LOCK_KEYS,
  PostgresAdvisoryLock,
  getAdvisoryLockKey,
  type AdvisoryLockConflictMode,
  type AdvisoryLockDataSource,
  type AdvisoryLockOptions,
  type AdvisoryLockSession,
  type IndexerDomain,
  type TypeOrmQueryRunner,
} from "./db/advisory-lock.js";
export {
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  createGracefulShutdown,
  type DestroyableDataSource,
  type GracefulShutdownController,
  type GracefulShutdownOptions,
  type ReleasableLock,
  type StoppablePoller,
} from "./lifecycle/shutdown.js";
export {
  LOG_LEVEL_PRIORITY,
  createLogger,
  logger,
  resolveLogLevel,
  shouldLog,
  type LogFields,
  type LogLevel,
  type LoggerOptions,
  type StructuredLogger,
} from "./logger/index.js";
export { SorobanPoller, type PollerOptions, type PollResult } from "./poller/index.js";
export {
  EventPollingRunner,
  toSorobanEventInput,
  type EventPollingOptions,
  type PollCursorStore,
} from "./poller/runner.js";
export * from "./handlers/index.js";
export { decodeTopics, decodeValue } from "./xdr/index.js";
export * from "./server/index.js";
