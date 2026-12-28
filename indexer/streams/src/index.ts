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

export { CancelAction } from "./db/entity/CancelAction.js";
export { Stream } from "./db/entity/Stream.js";
export { WithdrawalAction } from "./db/entity/WithdrawalAction.js";
export {
  DEFAULT_PAGE_SIZE,
  type ListStreamsFilter,
  MAX_PAGE_SIZE,
  type Page,
  STREAM_STATUS_SQL,
  type StreamPartyFilter,
  type StreamPersistence,
  StreamRepository,
  type TokenTvl,
} from "./db/repository.js";
export {
  type IntegerLike,
  STREAM_STATUSES,
  type StreamBalanceProjection,
  type StreamProjectionInput,
  type StreamStatus,
  type TokenBalanceSummary,
  deriveStreamStatus,
  projectStreamBalance,
  summarizeByToken,
  toBigInt,
  vestedAmountAt,
} from "./db/projection.js";
export {
  STREAM_STATUS_ENUM_NAME,
  STREAM_STATUS_VALUES,
  StreamStatus as StreamStatusEnum,
} from "./db/entity/StreamStatus.js";
export * from "./handlers/index.js";
