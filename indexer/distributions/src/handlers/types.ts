import { decodeScVal, decodedRecord, exactString } from "@fundable-indexer/common";

export interface DistributionCreatedPayload {
  distributionId: string;
  creator: string;
  token: string;
  totalAmount: string;
  recipientCount: number;
  transactionHash: string;
}
export interface TokensClaimedPayload {
  distributionId: string;
  claimant: string;
  amount: string;
  transactionHash: string;
}
export interface DistributionPausedPayload {
  distributionId: string;
  pausedBy: string;
  transactionHash: string;
}
export interface DistributionResumedPayload {
  distributionId: string;
  resumedBy: string;
  transactionHash: string;
}

type RecordInput = Record<string, unknown>;
function fields(data: unknown, tupleKeys: string[]): RecordInput {
  return decodedRecord(decodeScVal(data), tupleKeys);
}
function str(v: unknown): string {
  return exactString(v) ?? "";
}
function topicId(topics: unknown[]): string {
  return str(decodeScVal(topics[1]));
}
function tx(d: RecordInput, txHash?: string): string {
  return str(d.transactionHash ?? d.tx_hash ?? txHash);
}

export function parseDistributionCreated(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): DistributionCreatedPayload {
  const d = fields(data, ["creator", "token", "totalAmount", "deadline"]);
  const count = Number(d.recipientCount ?? d.recipient_count ?? 0);
  return {
    distributionId: str(d.distributionId ?? d.distribution_id) || topicId(topics),
    creator: str(d.creator ?? d.admin),
    token: str(d.token),
    totalAmount: str(d.totalAmount ?? d.total_amount),
    recipientCount: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    transactionHash: tx(d, txHash),
  };
}
export function parseTokensClaimed(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): TokensClaimedPayload {
  const d = fields(data, ["claimant", "amount"]);
  return {
    distributionId: str(d.distributionId ?? d.distribution_id) || topicId(topics),
    claimant: str(d.claimant),
    amount: str(d.amount ?? "0"),
    transactionHash: tx(d, txHash),
  };
}
export function parseDistributionPaused(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): DistributionPausedPayload {
  const d = fields(data, ["pausedBy"]);
  return {
    distributionId: str(d.distributionId ?? d.distribution_id) || topicId(topics),
    pausedBy: str(d.pausedBy ?? d.paused_by ?? d.admin),
    transactionHash: tx(d, txHash),
  };
}
export function parseDistributionResumed(
  data: unknown,
  topics: unknown[] = [],
  txHash?: string,
): DistributionResumedPayload {
  const d = fields(data, ["resumedBy"]);
  return {
    distributionId: str(d.distributionId ?? d.distribution_id) || topicId(topics),
    resumedBy: str(d.resumedBy ?? d.resumed_by ?? d.admin),
    transactionHash: tx(d, txHash),
  };
}
