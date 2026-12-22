import type { SorobanEventInput } from "./types.js";

/** A malformed Soroban event ID cannot be safely used for deduplication. */
export class MalformedEventIdError extends Error {
  readonly code = "MALFORMED_EVENT_ID";
  readonly retriable = false;
  constructor(id: string) {
    super(`Malformed Soroban event ID: ${id}`);
    this.name = "MalformedEventIdError";
  }
}

/** Extracts the numeric event position from a Soroban paging-token ID. */
export function deriveEventIndex(event: SorobanEventInput): number {
  const match = /^(\\d+)-(\\d+)$/.exec(event.id);
  if (!match?.[2]) throw new MalformedEventIdError(event.id);
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index)) throw new MalformedEventIdError(event.id);
  return index;
}
