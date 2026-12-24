import type { StreamPersistence } from "../db/repository.js";

export interface StreamHandlerDeps {
  streams: StreamPersistence;
}

export { deriveEventIndex } from "@fundable-indexer/common";
