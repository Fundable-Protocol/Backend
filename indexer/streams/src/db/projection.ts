/**
 * Deterministic balance projections for payment streams.
 *
 * All token amounts and timestamps are handled as `bigint` internally and
 * serialized back to base-10 strings. No floating-point math is used anywhere,
 * so results are exact and identical across runs and platforms. Linear vesting
 * rounds down (floor), which never over-reports what a recipient can withdraw.
 */

export const STREAM_STATUSES = ["active", "paused", "cancelled", "completed"] as const;

export type StreamStatus = (typeof STREAM_STATUSES)[number];

/** Integer-like values accepted by the projection helpers. Numbers are rejected on purpose. */
export type IntegerLike = string | bigint;

export interface StreamProjectionInput {
  totalAmount: IntegerLike;
  startTime: IntegerLike;
  endTime: IntegerLike;
  amountWithdrawn: IntegerLike;
  canceled: boolean;
  cliffTime?: IntegerLike | null | undefined;
  pausedAt?: IntegerLike | null | undefined;
  canceledAt?: IntegerLike | null | undefined;
}

export interface StreamBalanceProjection {
  /** Timestamp the projection was evaluated at. */
  at: string;
  /** Timestamp vesting was evaluated at: `at`, capped by a pause or cancellation. */
  effectiveTime: string;
  status: StreamStatus;
  totalAmount: string;
  /** Amount vested to the recipient so far (streamed-to-date). */
  streamedToDate: string;
  /** Amount the recipient has already withdrawn. */
  withdrawn: string;
  /** Vested amount still available for the recipient to withdraw. */
  withdrawable: string;
  /** Amount not yet vested. For a cancelled stream this is what returns to the sender. */
  unstreamed: string;
  /** Value still held for this stream (its contribution to TVL). */
  locked: string;
}

const UNSIGNED_INTEGER = /^\d+$/;

/** Parses a non-negative base-10 integer string (or bigint) without touching floats. */
export const toBigInt = (value: IntegerLike, field = "value"): bigint => {
  if (typeof value === "bigint") {
    if (value < 0n) throw new RangeError(`${field} must be non-negative, got ${value}`);
    return value;
  }
  if (typeof value !== "string" || !UNSIGNED_INTEGER.test(value)) {
    throw new TypeError(`${field} must be a non-negative integer string, got ${String(value)}`);
  }
  return BigInt(value);
};

const optionalBigInt = (value: IntegerLike | null | undefined, field: string): bigint | null =>
  value === null || value === undefined ? null : toBigInt(value, field);

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b);

const max = (a: bigint, b: bigint): bigint => (a > b ? a : b);

/**
 * Lifecycle status of a stream. Time-independent so it can be mirrored exactly in SQL
 * (see `StreamRepository.listStreams`).
 */
export const deriveStreamStatus = (
  stream: Pick<StreamProjectionInput, "canceled" | "pausedAt" | "totalAmount" | "amountWithdrawn">,
): StreamStatus => {
  if (stream.canceled) return "cancelled";
  if (stream.pausedAt !== null && stream.pausedAt !== undefined) return "paused";
  const total = toBigInt(stream.totalAmount, "totalAmount");
  const withdrawn = toBigInt(stream.amountWithdrawn, "amountWithdrawn");
  return withdrawn >= total ? "completed" : "active";
};

/**
 * Amount vested by `time`, ignoring pauses and cancellation.
 *
 * - Before `startTime`, or before `cliffTime` when one is set: 0.
 * - At or after `endTime`: the full `totalAmount`.
 * - In between: `totalAmount * (time - startTime) / (endTime - startTime)`, rounded down.
 */
export const vestedAmountAt = (
  totalAmount: bigint,
  startTime: bigint,
  endTime: bigint,
  time: bigint,
  cliffTime: bigint | null = null,
): bigint => {
  if (endTime < startTime) {
    throw new RangeError(`endTime (${endTime}) must not be before startTime (${startTime})`);
  }
  if (time < startTime) return 0n;
  if (cliffTime !== null && time < cliffTime) return 0n;
  if (time >= endTime) return totalAmount;
  return (totalAmount * (time - startTime)) / (endTime - startTime);
};

/**
 * Projects the balance of a stream at timestamp `at`.
 *
 * Vesting stops at `pausedAt` or `canceledAt`, whichever comes first. A cancelled
 * stream with no recorded cancel time (rows indexed before `canceledAt` existed)
 * is treated as vested only up to what was already withdrawn, so it never reports
 * a withdrawable balance it cannot prove.
 */
export const projectStreamBalance = (
  stream: StreamProjectionInput,
  at: IntegerLike,
): StreamBalanceProjection => {
  const total = toBigInt(stream.totalAmount, "totalAmount");
  const start = toBigInt(stream.startTime, "startTime");
  const end = toBigInt(stream.endTime, "endTime");
  const withdrawn = toBigInt(stream.amountWithdrawn, "amountWithdrawn");
  const cliff = optionalBigInt(stream.cliffTime, "cliffTime");
  const pausedAt = optionalBigInt(stream.pausedAt, "pausedAt");
  const canceledAt = optionalBigInt(stream.canceledAt, "canceledAt");
  const atTime = toBigInt(at, "at");
  const status = deriveStreamStatus(stream);

  let effectiveTime = atTime;
  if (pausedAt !== null) effectiveTime = min(effectiveTime, pausedAt);
  if (canceledAt !== null) effectiveTime = min(effectiveTime, canceledAt);

  let streamed: bigint;
  if (stream.canceled && canceledAt === null) {
    streamed = min(withdrawn, total);
  } else {
    streamed = vestedAmountAt(total, start, end, effectiveTime, cliff);
  }

  // Withdrawals can never legitimately exceed what has vested; clamp defensively.
  const withdrawable = max(streamed - withdrawn, 0n);
  const unstreamed = total - streamed;
  const locked = stream.canceled ? withdrawable : max(total - withdrawn, 0n);

  return {
    at: atTime.toString(),
    effectiveTime: effectiveTime.toString(),
    status,
    totalAmount: total.toString(),
    streamedToDate: streamed.toString(),
    withdrawn: withdrawn.toString(),
    withdrawable: withdrawable.toString(),
    unstreamed: unstreamed.toString(),
    locked: locked.toString(),
  };
};

export interface TokenBalanceSummary {
  token: string;
  streamCount: number;
  totalAmount: string;
  streamedToDate: string;
  withdrawn: string;
  withdrawable: string;
  unstreamed: string;
  locked: string;
}

/** Sums projections per token. Amounts of different tokens are never mixed. */
export const summarizeByToken = (
  entries: ReadonlyArray<{ token: string; projection: StreamBalanceProjection }>,
): TokenBalanceSummary[] => {
  const totals = new Map<
    string,
    {
      count: number;
      total: bigint;
      streamed: bigint;
      withdrawn: bigint;
      withdrawable: bigint;
      unstreamed: bigint;
      locked: bigint;
    }
  >();

  for (const { token, projection } of entries) {
    const acc = totals.get(token) ?? {
      count: 0,
      total: 0n,
      streamed: 0n,
      withdrawn: 0n,
      withdrawable: 0n,
      unstreamed: 0n,
      locked: 0n,
    };
    acc.count += 1;
    acc.total += BigInt(projection.totalAmount);
    acc.streamed += BigInt(projection.streamedToDate);
    acc.withdrawn += BigInt(projection.withdrawn);
    acc.withdrawable += BigInt(projection.withdrawable);
    acc.unstreamed += BigInt(projection.unstreamed);
    acc.locked += BigInt(projection.locked);
    totals.set(token, acc);
  }

  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([token, acc]) => ({
      token,
      streamCount: acc.count,
      totalAmount: acc.total.toString(),
      streamedToDate: acc.streamed.toString(),
      withdrawn: acc.withdrawn.toString(),
      withdrawable: acc.withdrawable.toString(),
      unstreamed: acc.unstreamed.toString(),
      locked: acc.locked.toString(),
    }));
};
