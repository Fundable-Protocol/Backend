export const commonPackage = {
  name: "@fundable-indexer/common",
  role: "shared-infrastructure",
} as const;

export {
  ConfigValidationError,
  config,
  loadConfig,
  loadIndexerConfig,
  type IndexerConfig,
} from "./config/index.js";
export {
  createSorobanClient,
  getRpcHealth,
  getRpcOldestLedger,
  sorobanClient,
  type SorobanHealthClient,
  type SorobanHealthStatus,
} from "./rpc/client.js";
export { IndexedEvent } from "./db/entity/IndexedEvent.js";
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
