import type { EventHandler, HandlerResult, SorobanEventInput } from "@fundable-indexer/common";
import { type StreamHandlerDeps, deriveEventIndex, withStreamTransaction } from "./persistence.js";
import { parseStreamFunded } from "./types.js";

const createStreamFundedHandlerInternal = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamFunded(event.data);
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
import { parseStreamFunded } from "./types.js";

export const createStreamFundedHandler = (deps: StreamHandlerDeps): EventHandler => {
  return async (event: SorobanEventInput): Promise<HandlerResult> => {
    try {
      const payload = parseStreamFunded(event.data, event.topic, event.txHash);

      if (!payload.streamId)
        return { ok: false, error: "Missing streamId in funded event", retriable: false };
      if (!payload.sender)
        return { ok: false, error: "Missing sender in funded event", retriable: false };
      if (!payload.token)
        return { ok: false, error: "Missing token in funded event", retriable: false };
      if (!payload.amount)
        return { ok: false, error: "Missing amount in funded event", retriable: false };
      if (!payload.transactionHash)
        return { ok: false, error: "Missing transactionHash in funded event", retriable: false };

      const { streamId, token, amount, transactionHash } = payload;
      const eventIndex = deriveEventIndex(event);

      const { alreadyProcessed } = await deps.streams.withEventTransaction(
        {
          contractId: event.contractId,
          ledgerNumber: event.ledger,
          txHash: transactionHash,
          eventIndex,
        },
        async (tx) => {
          await tx.fundStream({
            streamId,
            amount,
            ledger: event.ledger,
            ledgerClosedAt: event.ledgerClosedAt,
          });
        },
      );

      if (alreadyProcessed) {
        return { ok: true };
      }

      const log = deps.logger ?? defaultLogger;
      log.info("stream-funded", {
        streamId,
        amount,
        token,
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

export const createStreamFundedHandler = (deps: StreamHandlerDeps): EventHandler =>
  withStreamTransaction(
    deps,
    createStreamFundedHandlerInternal,
    createStreamFundedHandlerInternal(deps),
  );
