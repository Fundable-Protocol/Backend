import { readFileSync } from "node:fs";
import { commonPackage } from "@fundable-indexer/common";

export const streamsSchemaSdl = readFileSync(
  new URL("../schema.graphql", import.meta.url),
  "utf-8",
);

export const streamsPackage = {
  name: "@fundable-indexer/streams",
  role: "payment-stream-indexer",
  common: commonPackage.name,
} as const;

export { Stream } from "./db/entity/Stream.js";
export { WithdrawalAction } from "./db/entity/WithdrawalAction.js";
export { CancelAction } from "./db/entity/CancelAction.js";
export { StreamRepository, type StreamPersistence } from "./db/repository.js";
export * from "./handlers/index.js";
