import type { EventHandler, HandlerResult, SorobanEventInput } from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex, withStreamTransaction } from "./persistence.js";
import type {
	EventHandler,
	HandlerResult,
	SorobanEventInput,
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

      const eventIndex = deriveEventIndex(event);
      // Convert ISO string to unix timestamp in seconds for the bigint column
      const timestamp = String(Math.floor(Date.parse(event.ledgerClosedAt) / 1000) || 0);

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
            canceler: cancelledBy,
            txHash: transactionHash,
            timestamp,
          });
        },
      );

      if (alreadyProcessed) {
        return { ok: true };
      }

      console.info(
        `[stream-cancel] streamId=${streamId} cancelledBy=${cancelledBy} ledger=${event.ledger}`,
      );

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
