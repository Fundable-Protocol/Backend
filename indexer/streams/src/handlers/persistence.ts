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
}
export { deriveEventIndex } from "@fundable-indexer/common";
