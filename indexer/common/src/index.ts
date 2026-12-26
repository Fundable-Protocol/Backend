export const commonPackage = {
  name: "@fundable-indexer/common",
  role: "shared-infrastructure",
} as const;

export {
  ConfigValidationError,
  DEFAULT_INDEXER_PORT,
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
export { SorobanPoller, type PollerOptions, type PollResult } from "./poller/index.js";
export { IndexedEvent } from "./db/entity/IndexedEvent.js";
export { LedgerCursorEntity } from "./db/entity/LedgerCursor.js";
export { CursorRepository, type CursorRecord } from "./db/cursor-repository.js";
export { EventRepository } from "./db/repository.js";
export {
  LedgerRetentionError,
  SorobanPoller,
  type LedgerRetentionCheckResult,
  type LedgerRetentionErrorDetails,
  type PollerLogger,
  type PollerOptions,
  type PollResult,
  type StartupLedgerOptions,
} from "./poller/index.js";
export * from "./handlers/index.js";
export { decodeTopics, decodeValue } from "./xdr/index.js";
export * from "./server/index.js";
