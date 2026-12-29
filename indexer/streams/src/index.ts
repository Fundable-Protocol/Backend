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
  type CreateStreamInput,
  DEFAULT_PAGE_SIZE,
  type EventIdentity,
  type EventTransactionResult,
  type FundStreamInput,
  type ListStreamsFilter,
  MAX_PAGE_SIZE,
  type Page,
  type RecordCancelInput,
  type RecordWithdrawalInput,
  STREAM_STATUS_SQL,
  type StreamPartyFilter,
  type StreamPersistence,
  StreamRepository,
  type StreamUnitOfWork,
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
export * from "./handlers/index.js";
