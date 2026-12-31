import {
  type EventHandler,
  type TransactionalEventStore,
  claimedEventStore,
  withEventTransaction,
} from "@fundable-indexer/common";
import {
  type DistributionPersistence,
  DistributionRepository,
} from "../db/repository.js";

/** Subset of EventRepository used to coordinate indexed event identity. */
export interface EventIdentityStore extends TransactionalEventStore {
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

/** Bind domain writes to the same transaction as the event claim. */
export function withDistributionTransaction(
  deps: DistributionHandlerDeps,
  factory: (deps: DistributionHandlerDeps) => EventHandler,
  fallback: EventHandler,
): EventHandler {
  return withEventTransaction(deps.events, fallback, (manager) =>
    factory({
      distributions: new DistributionRepository(manager),
      events: claimedEventStore,
    }),
  );
}