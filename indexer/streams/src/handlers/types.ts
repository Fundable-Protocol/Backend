import { decodeScVal, decodedRecord, exactString } from "@fundable-indexer/common";

export interface StreamFundedPayload {
  streamId: string | undefined;
  sender: string | undefined;
  amount: string | undefined;
  token: string | undefined;
  transactionHash: string | undefined;
}
export interface StreamWithdrawalPayload {
  streamId: string | undefined;
  recipient: string | undefined;
  amount: string | undefined;
  transactionHash: string | undefined;
}
export interface StreamCancelPayload {
  streamId: string | undefined;
  cancelledBy: string | undefined;
  senderBalance: string | undefined;
  recipientBalance: string | undefined;
  transactionHash: string | undefined;
}
export interface StreamCreatedPayloadParsed {
  streamId: string | undefined;
  sender: string | undefined;
  recipient: string | undefined;
  token: string | undefined;
  amount: string | undefined;
  startTime: string | undefined;
  endTime: string | undefined;
  transactionHash: string | undefined;
}

type RecordInput = Record<string, unknown>;
function fields(data: unknown, tupleKeys: string[]): RecordInput {
  return decodedRecord(decodeScVal(data), tupleKeys);
}
function value(record: RecordInput, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const result = exactString(record[key]);
    if (result !== undefined) return result;
  }
  return undefined;
}
function topicId(topics: unknown[]): string | undefined {
  return exactString(decodeScVal(topics[1]));
}

export function parseStreamFunded(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): StreamFundedPayload {
  const d = fields(data, ["sender", "amount"]);
  return {
    streamId: value(d, "streamId", "stream_id") ?? topicId(topics),
    sender: value(d, "sender"),
    amount: value(d, "amount"),
    token: value(d, "token"),
    transactionHash: value(d, "transactionHash", "tx_hash") ?? txHash,
  };
}
export function parseStreamWithdrawal(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): StreamWithdrawalPayload {
  const d = fields(data, ["recipient", "caller", "amount"]);
  return {
    streamId: value(d, "streamId", "stream_id") ?? topicId(topics),
    recipient: value(d, "recipient", "to"),
    amount: value(d, "amount"),
    transactionHash: value(d, "transactionHash", "tx_hash") ?? txHash,
  };
}
export function parseStreamCancel(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): StreamCancelPayload {
  const d = fields(data, ["sender", "recipient", "senderBalance", "recipientBalance"]);
  return {
    streamId: value(d, "streamId", "stream_id") ?? topicId(topics),
    cancelledBy: value(d, "cancelledBy", "cancelled_by", "sender"),
    senderBalance: value(d, "senderBalance", "sender_balance"),
    recipientBalance: value(d, "recipientBalance", "recipient_balance"),
    transactionHash: value(d, "transactionHash", "tx_hash") ?? txHash,
  };
}
export function parseStreamCreated(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): StreamCreatedPayloadParsed {
  const d = fields(data, ["sender", "recipient", "token", "amount", "startTime", "endTime"]);
  return {
    streamId: value(d, "streamId", "stream_id") ?? topicId(topics),
    sender: value(d, "sender"),
    recipient: value(d, "recipient"),
    token: value(d, "token"),
    amount: value(d, "amount", "totalAmount", "total_amount"),
    startTime: value(d, "startTime", "start_time"),
    endTime: value(d, "endTime", "end_time"),
    transactionHash: value(d, "transactionHash", "tx_hash") ?? txHash,
  };
}
