export { HandlerRegistry } from "./registry.js";

export { deriveEventIndex, MalformedEventIdError } from "./event-index.js";

export { decodeScVal, decodeSorobanEvent, decodedRecord, exactString } from "./scval.js";
export { deriveEventIndex, MalformedEventIdError } from "./event-index.js";
export { HandlerFailedError, HandlerRegistry } from "./registry.js";
export type {
  EventHandler,
  HandlerFilter,
  HandlerResult,
  SorobanEventInput,
} from "./types.js";

export {
  claimedEventStore,
  withEventTransaction,
  type EventIdentity,
  type TransactionalEventStore,
} from "./transactional.js";
