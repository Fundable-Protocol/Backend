import type { DistributionPersistence } from "../db/repository.js";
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
/** Dependencies injected into each distribution event handler. */
export interface DistributionHandlerDeps {
  distributions: DistributionPersistence;
  events: EventIdentityStore;
}
export { deriveEventIndex } from "@fundable-indexer/common";
