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
  events: EventIdentityStore;
}
export { deriveEventIndex } from "@fundable-indexer/common";
