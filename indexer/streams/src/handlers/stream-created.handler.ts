import type { EventHandler, HandlerResult, SorobanEventInput } from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex } from "./persistence.js";
import { parseStreamCreated } from "./types.js";

export const createStreamCreatedHandler = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamCreated(event.data);

      if (!payload.streamId) return { ok: false, error: "Missing streamId in created event", retriable: false };
      if (!payload.sender) return { ok: false, error: "Missing sender in created event", retriable: false };
      if (!payload.recipient) return { ok: false, error: "Missing recipient in created event", retriable: false };
      if (!payload.token) return { ok: false, error: "Missing token in created event", retriable: false };
      if (!payload.amount) return { ok: false, error: "Missing amount in created event", retriable: false };
      if (!payload.startTime) return { ok: false, error: "Missing startTime in created event", retriable: false };
      if (!payload.endTime) return { ok: false, error: "Missing endTime in created event", retriable: false };
      if (!payload.transactionHash) return { ok: false, error: "Missing transactionHash in created event", retriable: false };
      if (!payload.streamId)
        return { ok: false, error: "Missing streamId in created event", retriable: false };
      if (!payload.sender)
        return { ok: false, error: "Missing sender in created event", retriable: false };
      if (!payload.recipient)
        return { ok: false, error: "Missing recipient in created event", retriable: false };
      if (!payload.amount)
        return { ok: false, error: "Missing amount in created event", retriable: false };
      if (!payload.startTime)
        return { ok: false, error: "Missing startTime in created event", retriable: false };
      if (!payload.endTime)
        return { ok: false, error: "Missing endTime in created event", retriable: false };
      if (!payload.transactionHash)
        return { ok: false, error: "Missing transactionHash in created event", retriable: false };

      const { streamId, sender, recipient, amount, startTime, endTime, transactionHash } = payload;
      const token = payload.token || "";
      const eventIndex = deriveEventIndex(event);

      const alreadyProcessed = await deps.events.isEventProcessed(
        event.contractId,
        event.ledger,
        payload.transactionHash,
        eventIndex,
      );
      if (alreadyProcessed) return { ok: true };

      await deps.streams.createStream({
        id: payload.streamId,
        sender: payload.sender,
        recipient: payload.recipient,
        token: payload.token,
        totalAmount: payload.amount,
        startTime: payload.startTime,
        endTime: payload.endTime,
      });

      const { alreadyProcessed } = await deps.streams.withEventTransaction(
        {
          contractId: event.contractId,
          ledgerNumber: event.ledger,
          txHash: transactionHash,
          eventIndex,
        },
        async (tx) => {
          await tx.createStream({
            id: streamId,
            sender,
            recipient,
            token,
            totalAmount: amount,
            startTime,
            endTime,
          });
        },
      );

      if (alreadyProcessed) {
        return { ok: true };
      }

      console.info(`[stream-created] streamId=${streamId} amount=${amount} ledger=${event.ledger}`);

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
