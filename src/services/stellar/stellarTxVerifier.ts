export type StellarTxStatus = 'SUCCESS' | 'FAILED' | 'NOT_FOUND';

export interface StellarTxVerificationResult {
  status: StellarTxStatus;
  ledger: number | null;
  blockTimestamp: Date | null;
  raw?: Record<string, unknown>;
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export class StellarRpcError extends Error {
  public readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'StellarRpcError';
    this.cause = cause;
  }
}

interface SorobanGetTransactionResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: {
    status?: string;
    ledger?: number;
    createdAt?: number | string;
    [key: string]: unknown;
  };
  error?: {
    code?: number;
    message?: string;
    data?: unknown;
  };
}

function parseLedger(ledger: unknown): number | null {
  if (typeof ledger === 'number' && Number.isFinite(ledger)) {
    return ledger;
  }
  if (typeof ledger === 'string' && ledger.trim() !== '') {
    const parsed = Number(ledger);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function parseBlockTimestamp(createdAt: unknown): Date | null {
  if (createdAt === undefined || createdAt === null) {
    return null;
  }
  const seconds =
    typeof createdAt === 'number'
      ? createdAt
      : typeof createdAt === 'string' && createdAt.trim() !== ''
        ? Number(createdAt)
        : Number.NaN;

  if (!Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }

  return new Date(seconds * 1000);
}

export class StellarTxVerifier {
  constructor(
    private readonly rpcUrl: string,
    private readonly fetchFn: FetchLike = fetch
  ) {
    if (!rpcUrl || rpcUrl.trim() === '') {
      throw new Error('Stellar RPC URL is required');
    }
  }

  async getTransaction(hash: string): Promise<StellarTxVerificationResult> {
    const trimmedHash = hash.trim();
    if (!trimmedHash) {
      throw new Error('Transaction hash is required');
    }

    let response: Response;
    try {
      response = await this.fetchFn(this.rpcUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getTransaction',
          params: { hash: trimmedHash },
        }),
      });
    } catch (error) {
      throw new StellarRpcError(
        `Failed to call Soroban RPC getTransaction: ${error instanceof Error ? error.message : String(error)}`,
        error
      );
    }

    if (!response.ok) {
      throw new StellarRpcError(
        `Soroban RPC getTransaction returned HTTP ${response.status}`
      );
    }

    let payload: SorobanGetTransactionResponse;
    try {
      payload = (await response.json()) as SorobanGetTransactionResponse;
    } catch (error) {
      throw new StellarRpcError(
        `Failed to parse Soroban RPC getTransaction response: ${error instanceof Error ? error.message : String(error)}`,
        error
      );
    }

    if (payload.error) {
      throw new StellarRpcError(
        `Soroban RPC getTransaction error (${payload.error.code ?? 'unknown'}): ${payload.error.message ?? 'Unknown RPC error'}`,
        payload.error
      );
    }

    const result = payload.result;
    const rawStatus = result?.status;

    if (
      rawStatus !== 'SUCCESS' &&
      rawStatus !== 'FAILED' &&
      rawStatus !== 'NOT_FOUND'
    ) {
      throw new StellarRpcError(
        `Unexpected Soroban RPC getTransaction status: ${String(rawStatus)}`
      );
    }

    return {
      status: rawStatus,
      ledger: parseLedger(result?.ledger),
      blockTimestamp: parseBlockTimestamp(result?.createdAt),
      raw: result,
    };
  }
}
