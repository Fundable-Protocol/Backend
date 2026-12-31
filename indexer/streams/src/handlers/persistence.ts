import {
  type EventHandler,
  type TransactionalEventStore,
  claimedEventStore,
  withEventTransaction,
} from "@fundable-indexer/common";
import { type StreamPersistence, StreamRepository } from "../db/repository.js";

export interface EventIdentityStore extends TransactionalEventStore {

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

}
export interface StreamHandlerDeps {
  streams: StreamPersistence;
  events: EventIdentityStore;
}

export { deriveEventIndex } from "@fundable-indexer/common";

/** Bind domain writes to the same transaction as the event claim. */
export function withStreamTransaction(
  deps: StreamHandlerDeps,
  factory: (deps: StreamHandlerDeps) => EventHandler,
  fallback: EventHandler,
): EventHandler {
  return withEventTransaction(deps.events, fallback, (manager) =>
    factory({
      streams: new StreamRepository(manager),
      events: claimedEventStore,
    }),
  );
}