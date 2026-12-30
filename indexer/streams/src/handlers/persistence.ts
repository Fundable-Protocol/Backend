import type { StructuredLogger } from "@fundable-indexer/common";
import type { StreamPersistence } from "../db/repository.js";

export interface EventIdentityStore {
  isEventProcessed(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
  ): Promise<boolean>;
  recordEventProcessed(
    contractId: string,
    ledgerNumber: number,
    txHash: string,
    eventIndex: number,
  ): Promise<boolean>;
}

export interface StreamHandlerDeps {
  streams: StreamPersistence;
  /** Legacy dedupe store; event identity is now written in the same transaction. */
  events?: EventIdentityStore;
  logger?: StructuredLogger;
}

export { deriveEventIndex } from "@fundable-indexer/common";
