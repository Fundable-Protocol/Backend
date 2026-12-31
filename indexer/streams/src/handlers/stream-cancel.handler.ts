import type { EventHandler, HandlerResult, SorobanEventInput } from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex, withStreamTransaction } from "./persistence.js";
import type {
	EventHandler,
	HandlerResult,
	SorobanEventInput,
import {
  type EventHandler,
  type HandlerResult,
  type SorobanEventInput,
  logger as defaultLogger,
} from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex } from "./persistence.js";
import { parseStreamCancel } from "./types.js";

const createStreamCancelHandlerInternal = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamCancel(event.data);

      if (!payload.streamId)
        return { ok: false, error: "Missing streamId in cancel event", retriable: false };
      if (!payload.cancelledBy)
        return { ok: false, error: "Missing cancelledBy in cancel event", retriable: false };
      if (!payload.transactionHash)
        return { ok: false, error: "Missing transactionHash in cancel event", retriable: false };

      const { streamId, cancelledBy, transactionHash } = payload;
      const eventIndex = deriveEventIndex(event);

      const { alreadyProcessed } = await deps.streams.withEventTransaction(
        {
          contractId: event.contractId,
          ledgerNumber: event.ledger,
          txHash: transactionHash,
          eventIndex,
        },
        async (tx) => {
          await tx.recordCancel({
            streamId,
            cancelledBy,
            senderBalance: payload.senderBalance ?? "0",
            recipientBalance: payload.recipientBalance ?? "0",
            transactionHash,
            ledger: event.ledger,
            ledgerClosedAt: event.ledgerClosedAt,
          });
        },
      );

      if (alreadyProcessed) {
        return { ok: true };
      }

      const log = deps.logger ?? defaultLogger;
      log.info("stream-cancel", {
        streamId,
        cancelledBy,
        contractId: event.contractId,
        ledger: event.ledger,
        txHash: transactionHash,
      });

      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        retriable: true,
      };
    }
  };
};

export const createStreamCancelHandler = (deps: StreamHandlerDeps): EventHandler =>
  withStreamTransaction(
    deps,
    createStreamCancelHandlerInternal,
    createStreamCancelHandlerInternal(deps),
  );
