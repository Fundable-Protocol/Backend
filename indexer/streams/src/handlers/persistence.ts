import {
  type EventHandler,
  type SorobanEventInput,
  type TransactionalEventStore,
  claimedEventStore,
  withEventTransaction,
} from "@fundable-indexer/common";
import { type StreamPersistence, StreamRepository } from "../db/repository.js";

export interface EventIdentityStore extends TransactionalEventStore {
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

export function deriveEventIndex(event: SorobanEventInput): number {
  const segments = event.id.split("-");
  const last = segments[segments.length - 1];
  const parsed = Number.parseInt(last ?? "", 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Bind domain writes to the same transaction as the event claim. */
export function withStreamTransaction(
  deps: StreamHandlerDeps,
  factory: (deps: StreamHandlerDeps) => EventHandler,
  fallback: EventHandler,
): EventHandler {
  return withEventTransaction(deps.events, fallback, (manager) =>
    factory({ streams: new StreamRepository(manager), events: claimedEventStore }),
  );
}
