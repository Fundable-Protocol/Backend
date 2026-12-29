import type { StructuredLogger } from "@fundable-indexer/common";
import type { StreamPersistence } from "../db/repository.js";

/** Subset of EventRepository used to coordinate indexed event identity. */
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
  events?: EventIdentityStore;
  logger?: StructuredLogger;
}

export { deriveEventIndex } from "@fundable-indexer/common";
