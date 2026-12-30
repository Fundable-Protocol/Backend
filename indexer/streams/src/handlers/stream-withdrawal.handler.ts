import type { EventHandler, HandlerResult, SorobanEventInput } from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex, withStreamTransaction } from "./persistence.js";
import { parseStreamWithdrawal } from "./types.js";

const createStreamWithdrawalHandlerInternal = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamWithdrawal(event.data);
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
import { parseStreamWithdrawal } from "./types.js";

export const createStreamWithdrawalHandler = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamWithdrawal(event.data, event.topic, event.txHash);

      if (!payload.streamId)
        return { ok: false, error: "Missing streamId in withdrawal event", retriable: false };
      if (!payload.recipient)
        return { ok: false, error: "Missing recipient in withdrawal event", retriable: false };
      if (!payload.amount)
        return { ok: false, error: "Missing amount in withdrawal event", retriable: false };
      if (!payload.transactionHash)
        return {
          ok: false,
          error: "Missing transactionHash in withdrawal event",
          retriable: false,
        };

      const { streamId, recipient, amount, transactionHash } = payload;
      const eventIndex = deriveEventIndex(event);

      const { alreadyProcessed } = await deps.streams.withEventTransaction(
        {
          contractId: event.contractId,
          ledgerNumber: event.ledger,
          txHash: transactionHash,
          eventIndex,
        },
        async (tx) => {
          await tx.recordWithdrawal({
            streamId,
            recipient,
            amount,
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
      log.info("stream-withdrawal", {
        streamId,
        recipient,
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

export const createStreamWithdrawalHandler = (deps: StreamHandlerDeps): EventHandler =>
  withStreamTransaction(
    deps,
    createStreamWithdrawalHandlerInternal,
    createStreamWithdrawalHandlerInternal(deps),
  );
