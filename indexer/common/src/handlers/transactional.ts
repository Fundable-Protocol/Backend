import type { EntityManager } from "typeorm";
import type { EventHandler, HandlerResult } from "./types.js";

export interface EventIdentity {
  contractId: string;
  ledgerNumber: number;
  txHash: string;
  eventIndex: number;
}

export interface TransactionalEventStore {
  processOnce?(
    identity: EventIdentity,
    work: (manager: EntityManager) => Promise<void>,
  ): Promise<boolean>;
}

/** Identity callbacks for a handler whose event is already claimed in its transaction. */
export const claimedEventStore = {
  isEventProcessed: async () => false,
  recordEventProcessed: async () => true,
};

class HandlerRejected extends Error {
  constructor(readonly result: Extract<HandlerResult, { ok: false }>) {
    super(result.error);
  }
}

/**
 * When backed by EventRepository, claim the event and run its writes in one
 * transaction. Lightweight stores can continue to use the original handler.
 */
export function withEventTransaction(
  store: TransactionalEventStore,
  fallback: EventHandler,
  scopedHandler: (manager: EntityManager) => EventHandler,
): EventHandler {
  if (!store.processOnce) return fallback;
  const processOnce = store.processOnce.bind(store);
  return async (event) => {
    const data = event.data as { transactionHash?: unknown; tx_hash?: unknown } | null;
    const txHash =
      data && typeof data === "object" ? (data.transactionHash ?? data.tx_hash) : undefined;
    const index = /-(\d+)$/.exec(event.id)?.[1];
    const eventIndex = index === undefined ? Number.NaN : Number(index);
    if (
      typeof txHash !== "string" ||
      !txHash ||
      !Number.isSafeInteger(eventIndex) ||
      eventIndex > 2147483647
    ) {
      return { ok: false, error: "Missing or invalid event identity", retriable: false };
    }
    try {
      await processOnce(
        {
          contractId: event.contractId,
          ledgerNumber: event.ledger,
          txHash,
          eventIndex,
        },
        async (manager) => {
          const result = await scopedHandler(manager)(event);
          if (!result.ok) throw new HandlerRejected(result);
        },
      );
      return { ok: true };
    } catch (error) {
      if (error instanceof HandlerRejected) return error.result;
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        retriable: true,
      };
    }
  };
}
