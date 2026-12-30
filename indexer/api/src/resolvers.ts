import type { DataSource } from "typeorm";

import {
  ClaimAction,
  DistributionBatch,
  type DistributionStatus,
} from "@fundable-indexer/distributions";
import { CancelAction, Stream, WithdrawalAction } from "@fundable-indexer/streams";

import {
  type Connection,
  type PaginationArgs,
  type SortArgs,
  applySorting,
  loadConnection,
} from "./pagination.js";

export interface GraphQLContext {
  dataSource: DataSource;
}

interface StreamFilterArgs {
  sender?: string | null;
  recipient?: string | null;
  token?: string | null;
  status?: "ACTIVE" | "CANCELLED" | "COMPLETED" | null;
  contractId?: string | null;
}

interface DistributionFilterArgs {
  distributor?: string | null;
  token?: string | null;
  status?: DistributionStatus | null;
  contractId?: string | null;
}

interface ClaimFilterArgs {
  batchId?: string | null;
  claimant?: string | null;
}

interface StreamRow {
  id: string;
  contractId: string;
  sender: string;
  recipient: string;
  token: string;
  depositedAmount: string;
  withdrawnAmount: string;
  startTime: string;
  stopTime: string;
  status: string;
  ledger: number;
  ledgerClosedAt: string;
  createdAt: Date;
  updatedAt: Date;
}

interface WithdrawalActionRow {
  id: string;
  streamId: string;
  recipient: string;
  amount: string;
  ledger: number;
  ledgerClosedAt: string;
  transactionHash: string;
  createdAt: Date;
}

interface CancelActionRow {
  id: string;
  streamId: string;
  cancelledBy: string;
  senderBalance: string;
  recipientBalance: string;
  ledger: number;
  ledgerClosedAt: string;
  transactionHash: string;
  createdAt: Date;
}

interface DistributionBatchRow {
  id: string;
  contractId: string;
  distributor: string;
  token: string;
  totalAmount: string;
  claimedAmount: string;
  recipientCount: number;
  status: string;
  pausedAt: string | null;
  resumedAt: string | null;
  uniqueRef: string;
  ledgerNumber: number;
  txHash: string;
  createdAt: Date;
  updatedAt: Date;
}

interface ClaimActionRow {
  id: string;
  batchId: string;
  claimant: string;
  amount: string;
  txHash: string;
  ledgerNumber: number;
  eventTimestamp: string;
  createdAt: Date;
}

const STREAM_SORT_COLUMNS: Record<string, string> = {
  ID: "stream.id",
  CREATED_AT: "stream.createdAt",
  START_TIME: "stream.startTime",
  STOP_TIME: "stream.stopTime",
  TOTAL_AMOUNT: "stream.depositedAmount",
};

const DISTRIBUTION_SORT_COLUMNS: Record<string, string> = {
  ID: "distributionBatch.id",
  CREATED_AT: "distributionBatch.createdAt",
  LEDGER_NUMBER: "distributionBatch.ledgerNumber",
  TOTAL_AMOUNT: "distributionBatch.totalAmount",
  CLAIMED_AMOUNT: "distributionBatch.claimedAmount",
};

const CLAIM_SORT_COLUMNS: Record<string, string> = {
  ID: "claim.id",
  CREATED_AT: "claim.createdAt",
  EVENT_TIMESTAMP: "claim.eventTimestamp",
  AMOUNT: "claim.amount",
};

function formatDate(value: Date | string | null | undefined): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value ?? "";
}

function mapStream(row: StreamRow) {
  return {
    id: row.id,
    contractId: row.contractId,
    sender: row.sender,
    recipient: row.recipient,
    token: row.token,
    depositedAmount: row.depositedAmount,
    withdrawnAmount: row.withdrawnAmount,
    startTime: row.startTime,
    stopTime: row.stopTime,
    status: row.status,
    ledger: row.ledger,
    ledgerClosedAt: row.ledgerClosedAt,
    createdAt: formatDate(row.createdAt),
    updatedAt: formatDate(row.updatedAt),
  };
}

function mapWithdrawalAction(row: WithdrawalActionRow) {
  return {
    id: row.id,
    streamId: row.streamId,
    recipient: row.recipient,
    amount: row.amount,
    ledger: row.ledger,
    ledgerClosedAt: row.ledgerClosedAt,
    transactionHash: row.transactionHash,
    createdAt: formatDate(row.createdAt),
  };
}

function mapCancelAction(row: CancelActionRow) {
  return {
    id: row.id,
    streamId: row.streamId,
    cancelledBy: row.cancelledBy,
    senderBalance: row.senderBalance,
    recipientBalance: row.recipientBalance,
    ledger: row.ledger,
    ledgerClosedAt: row.ledgerClosedAt,
    transactionHash: row.transactionHash,
    createdAt: formatDate(row.createdAt),
  };
}

function mapDistributionBatch(row: DistributionBatchRow) {
  return {
    id: row.id,
    contractId: row.contractId,
    distributor: row.distributor,
    token: row.token,
    totalAmount: row.totalAmount,
    claimedAmount: row.claimedAmount,
    recipientCount: row.recipientCount,
    status: row.status,
    pausedAt: row.pausedAt ?? null,
    resumedAt: row.resumedAt ?? null,
    uniqueRef: row.uniqueRef,
    ledgerNumber: row.ledgerNumber,
    txHash: row.txHash,
    createdAt: formatDate(row.createdAt),
    updatedAt: formatDate(row.updatedAt),
  };
}

function mapClaimAction(row: ClaimActionRow) {
  return {
    id: row.id,
    batchId: row.batchId,
    claimant: row.claimant,
    amount: row.amount,
    txHash: row.txHash,
    ledgerNumber: row.ledgerNumber,
    eventTimestamp: row.eventTimestamp,
    createdAt: formatDate(row.createdAt),
  };
}

async function queryStreams(
  dataSource: DataSource,
  filter: StreamFilterArgs | null | undefined,
  pagination: PaginationArgs | null | undefined,
  sort: SortArgs | null | undefined,
): Promise<Connection<ReturnType<typeof mapStream>>> {
  const qb = dataSource.getRepository(Stream).createQueryBuilder("stream");

  if (filter?.sender) {
    qb.andWhere("stream.sender = :sender", { sender: filter.sender });
  }
  if (filter?.recipient) {
    qb.andWhere("stream.recipient = :recipient", {
      recipient: filter.recipient,
    });
  }
  if (filter?.token) {
    qb.andWhere("stream.token = :token", { token: filter.token });
  }
  if (filter?.status) {
    qb.andWhere("stream.status = :status", { status: filter.status });
  }
  if (filter?.contractId) {
    qb.andWhere("stream.contractId = :contractId", { contractId: filter.contractId });
  }

  applySorting(qb, STREAM_SORT_COLUMNS, sort, "stream.createdAt", "DESC");
  return loadConnection(qb, pagination, mapStream);
}

async function queryClaims(
  dataSource: DataSource,
  filter: ClaimFilterArgs | null | undefined,
  pagination: PaginationArgs | null | undefined,
  sort: SortArgs | null | undefined,
): Promise<Connection<ReturnType<typeof mapClaimAction>>> {
  const qb = dataSource.getRepository(ClaimAction).createQueryBuilder("claim");

  if (filter?.batchId) {
    qb.andWhere("claim.batchId = :batchId", { batchId: filter.batchId });
  }
  if (filter?.claimant) {
    qb.andWhere("claim.claimant = :claimant", { claimant: filter.claimant });
  }

  applySorting(qb, CLAIM_SORT_COLUMNS, sort, "claim.createdAt", "DESC");
  return loadConnection(qb, pagination, mapClaimAction);
}

async function queryDistributionBatches(
  dataSource: DataSource,
  filter: DistributionFilterArgs | null | undefined,
  pagination: PaginationArgs | null | undefined,
  sort: SortArgs | null | undefined,
): Promise<Connection<ReturnType<typeof mapDistributionBatch>>> {
  const qb = dataSource.getRepository(DistributionBatch).createQueryBuilder("distributionBatch");

  if (filter?.distributor) {
    qb.andWhere("distributionBatch.distributor = :distributor", {
      distributor: filter.distributor,
    });
  }
  if (filter?.token) {
    qb.andWhere("distributionBatch.token = :token", { token: filter.token });
  }
  if (filter?.status) {
    qb.andWhere("distributionBatch.status = :status", {
      status: filter.status,
    });
  }
  if (filter?.contractId) {
    qb.andWhere("distributionBatch.contractId = :contractId", {
      contractId: filter.contractId,
    });
  }

  applySorting(qb, DISTRIBUTION_SORT_COLUMNS, sort, "distributionBatch.createdAt", "DESC");
  return loadConnection(qb, pagination, mapDistributionBatch);
}

export function createResolvers(dataSource: DataSource): Record<string, unknown> {
  const emptyFilter = {} as const;

  return {
    Query: {
      stream: async (
        _parent: unknown,
        args: { id: string },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => {
        const row = await contextDataSource
          .getRepository(Stream)
          .findOne({ where: { id: args.id } });
        return row ? mapStream(row) : null;
      },
      streams: (
        _parent: unknown,
        args: {
          filter?: StreamFilterArgs | null;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => queryStreams(contextDataSource, args.filter, args.pagination, args.sort),
      streamsByRecipient: (
        _parent: unknown,
        args: {
          recipient: string;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryStreams(
          contextDataSource,
          { ...emptyFilter, recipient: args.recipient },
          args.pagination,
          args.sort,
        ),
      streamsBySender: (
        _parent: unknown,
        args: {
          sender: string;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryStreams(
          contextDataSource,
          { ...emptyFilter, sender: args.sender },
          args.pagination,
          args.sort,
        ),
      distributionBatch: async (
        _parent: unknown,
        args: { id: string },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => {
        const row = await contextDataSource
          .getRepository(DistributionBatch)
          .findOne({ where: { id: args.id } });
        return row ? mapDistributionBatch(row) : null;
      },
      distributionBatches: (
        _parent: unknown,
        args: {
          filter?: DistributionFilterArgs | null;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => queryDistributionBatches(contextDataSource, args.filter, args.pagination, args.sort),
      distributionBatchesByDistributor: (
        _parent: unknown,
        args: {
          distributor: string;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryDistributionBatches(
          contextDataSource,
          { ...emptyFilter, distributor: args.distributor },
          args.pagination,
          args.sort,
        ),
      claimAction: async (
        _parent: unknown,
        args: { id: string },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => {
        const row = await contextDataSource
          .getRepository(ClaimAction)
          .findOne({ where: { id: args.id } });
        return row ? mapClaimAction(row) : null;
      },
      claims: (
        _parent: unknown,
        args: {
          filter?: ClaimFilterArgs | null;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) => queryClaims(contextDataSource, args.filter, args.pagination, args.sort),
      claimsByClaimant: (
        _parent: unknown,
        args: {
          claimant: string;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryClaims(
          contextDataSource,
          { ...emptyFilter, claimant: args.claimant },
          args.pagination,
          args.sort,
        ),
      claimsByBatch: (
        _parent: unknown,
        args: {
          batchId: string;
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryClaims(
          contextDataSource,
          { ...emptyFilter, batchId: args.batchId },
          args.pagination,
          args.sort,
        ),
    },
    Stream: {
      withdrawals: async (
        parent: { id: string },
        _args: unknown,
        { dataSource: contextDataSource }: GraphQLContext,
      ) => {
        const rows = await contextDataSource.getRepository(WithdrawalAction).find({
          where: { streamId: parent.id },
          order: { createdAt: "ASC" },
        });
        return rows.map(mapWithdrawalAction);
      },
      cancelAction: async (
        parent: { id: string },
        _args: unknown,
        { dataSource: contextDataSource }: GraphQLContext,
      ) => {
        const row = await contextDataSource.getRepository(CancelAction).findOne({
          where: { streamId: parent.id },
          order: { createdAt: "DESC" },
        });
        return row ? mapCancelAction(row) : null;
      },
    },
    DistributionBatch: {
      claims: (
        parent: { id: string },
        args: {
          pagination?: PaginationArgs | null;
          sort?: SortArgs | null;
        },
        { dataSource: contextDataSource }: GraphQLContext,
      ) =>
        queryClaims(
          contextDataSource,
          { ...emptyFilter, batchId: parent.id },
          args.pagination,
          args.sort,
        ),
    },
  };
}
