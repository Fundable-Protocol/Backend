import { commonPackage } from "@fundable-indexer/common";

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
  type EventIdentity,
  type EventTransactionResult,
  type FundStreamInput,
  type RecordCancelInput,
  type RecordWithdrawalInput,
  type StreamPersistence,
  StreamRepository,
  type StreamUnitOfWork,
} from "./db/repository.js";
export * from "./handlers/index.js";
