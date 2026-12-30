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
import { StreamStatus } from "../db/entity/StreamStatus.js";
import { type StreamHandlerDeps, deriveEventIndex } from "./persistence.js";
import { parseStreamCreated } from "./types.js";

const createStreamCreatedHandlerInternal = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamCreated(event.data, event.topic, event.txHash);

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
            contractId: event.contractId,
            sender,
            recipient,
            token,
            depositedAmount: amount,
            startTime,
            stopTime: endTime,
            status: StreamStatus.ACTIVE,
            ledger: event.ledger,
            ledgerClosedAt: event.ledgerClosedAt,
          });
        },
      );

      if (alreadyProcessed) {
        return { ok: true };
      }

      const log = deps.logger ?? defaultLogger;
      log.info("stream-created", {
        streamId,
        amount,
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

export const createStreamCreatedHandler = (deps: StreamHandlerDeps): EventHandler =>
  withStreamTransaction(
    deps,
    createStreamCreatedHandlerInternal,
    createStreamCreatedHandlerInternal(deps),
  );
