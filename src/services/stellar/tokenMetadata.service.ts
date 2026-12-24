import {
  Account,
  BASE_FEE,
  Contract,
  StrKey,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';

const DEFAULT_SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
const DEFAULT_STELLAR_NETWORK_PASSPHRASE =
  'Test SDF Network ; September 2015';
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Well-known Stellar zero Ed25519 public key used as a dummy source account
 * for read-only Soroban RPC simulations. No secret key or signing is required.
 */
const SIMULATION_SOURCE_ACCOUNT =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export interface TokenMetadata {
  contractId: string;
  network: string;
  decimals: number;
  symbol: string;
  name: string;
}

export type TokenMetadataErrorCode =
  | 'INVALID_CONTRACT_ID'
  | 'NOT_A_TOKEN_CONTRACT'
  | 'RPC_ERROR';

export class TokenMetadataError extends Error {
  public readonly code: TokenMetadataErrorCode;
  public readonly contractId: string;
  public readonly network: string;

  constructor(
    code: TokenMetadataErrorCode,
    message: string,
    details: { contractId: string; network: string; cause?: unknown }
  ) {
    super(message, { cause: details.cause });
    this.name = 'TokenMetadataError';
    this.code = code;
    this.contractId = details.contractId;
    this.network = details.network;
  }
}

export interface SorobanRpcSimulator {
  simulateTransaction(
    _tx: Transaction
  ): Promise<rpc.Api.SimulateTransactionResponse>;
}

export interface TokenMetadataServiceOptions {
  rpcUrl?: string;
  networkPassphrase?: string;
  cacheTtlMs?: number;
  server?: SorobanRpcSimulator;
  serverFactory?: (_rpcUrl: string) => SorobanRpcSimulator;
  now?: () => number;
}

export interface GetTokenMetadataOptions {
  network?: string;
  rpcUrl?: string;
}

interface CacheEntry {
  value: TokenMetadata;
  expiresAt: number;
}

export class TokenMetadataService {
  private readonly defaultRpcUrl: string;
  private readonly defaultNetwork: string;
  private readonly cacheTtlMs: number;
  private readonly injectedServer?: SorobanRpcSimulator;
  private readonly serverFactory: (_rpcUrl: string) => SorobanRpcSimulator;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly serversByUrl = new Map<string, SorobanRpcSimulator>();

  constructor(options: TokenMetadataServiceOptions = {}) {
    this.defaultRpcUrl =
      options.rpcUrl ??
      process.env.SOROBAN_RPC_URL ??
      DEFAULT_SOROBAN_RPC_URL;
    this.defaultNetwork =
      options.networkPassphrase ??
      process.env.STELLAR_NETWORK_PASSPHRASE ??
      DEFAULT_STELLAR_NETWORK_PASSPHRASE;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.injectedServer = options.server;
    this.serverFactory =
      options.serverFactory ?? ((url: string) => new rpc.Server(url));
    this.now = options.now ?? (() => Date.now());
  }

  public async getTokenMetadata(
    contractId: string,
    options: GetTokenMetadataOptions = {}
  ): Promise<TokenMetadata> {
    const network = options.network ?? this.defaultNetwork;
    const rpcUrl = options.rpcUrl ?? this.defaultRpcUrl;

    if (!StrKey.isValidContract(contractId)) {
      throw new TokenMetadataError(
        'INVALID_CONTRACT_ID',
        `Invalid Soroban contract ID: ${contractId}`,
        { contractId, network }
      );
    }

    const cacheKey = this.getCacheKey(network, contractId);
    const cached = this.cache.get(cacheKey);
    const currentTime = this.now();

    if (cached && cached.expiresAt > currentTime) {
      return cached.value;
    }

    if (cached) {
      this.cache.delete(cacheKey);
    }

    const server = this.getServer(rpcUrl);

    const [decimalsRaw, symbolRaw, nameRaw] = await Promise.all([
      this.simulateCall(server, contractId, network, 'decimals'),
      this.simulateCall(server, contractId, network, 'symbol'),
      this.simulateCall(server, contractId, network, 'name'),
    ]);

    const decimals = this.parseDecimals(decimalsRaw, contractId, network);
    const symbol = this.parseNonEmptyString(
      symbolRaw,
      'symbol',
      contractId,
      network
    );
    const name = this.parseNonEmptyString(nameRaw, 'name', contractId, network);

    const metadata: TokenMetadata = {
      contractId,
      network,
      decimals,
      symbol,
      name,
    };

    if (this.cacheTtlMs > 0) {
      this.cache.set(cacheKey, {
        value: metadata,
        expiresAt: this.now() + this.cacheTtlMs,
      });
    }

    return metadata;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  private getCacheKey(network: string, contractId: string): string {
    return `${network}:${contractId}`;
  }

  private getServer(rpcUrl: string): SorobanRpcSimulator {
    if (this.injectedServer) {
      return this.injectedServer;
    }

    let server = this.serversByUrl.get(rpcUrl);
    if (!server) {
      server = this.serverFactory(rpcUrl);
      this.serversByUrl.set(rpcUrl, server);
    }

    return server;
  }

  private async simulateCall(
    server: SorobanRpcSimulator,
    contractId: string,
    network: string,
    method: 'decimals' | 'symbol' | 'name'
  ): Promise<unknown> {
    const sourceAccount = new Account(SIMULATION_SOURCE_ACCOUNT, '0');
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: network,
    })
      .addOperation(contract.call(method))
      .setTimeout(30)
      .build();

    let response: rpc.Api.SimulateTransactionResponse;
    try {
      response = await server.simulateTransaction(tx);
    } catch (error) {
      throw new TokenMetadataError(
        'RPC_ERROR',
        `Soroban RPC simulateTransaction failed for ${method}() on ${contractId}`,
        { contractId, network, cause: error }
      );
    }

    if (!rpc.Api.isSimulationSuccess(response) || !response.result) {
      const errorDetail =
        'error' in response && typeof response.error === 'string'
          ? response.error
          : 'missing simulation result';
      throw new TokenMetadataError(
        'NOT_A_TOKEN_CONTRACT',
        `Contract ${contractId} failed SEP-41 ${method}() simulation: ${errorDetail}`,
        { contractId, network }
      );
    }

    return scValToNative(response.result.retval);
  }

  private parseDecimals(
    value: unknown,
    contractId: string,
    network: string
  ): number {
    const numeric =
      typeof value === 'bigint' ? Number(value) : value;

    if (
      typeof numeric !== 'number' ||
      !Number.isInteger(numeric) ||
      numeric < 0 ||
      numeric > 255
    ) {
      throw new TokenMetadataError(
        'NOT_A_TOKEN_CONTRACT',
        `Contract ${contractId} returned invalid SEP-41 decimals() value`,
        { contractId, network }
      );
    }

    return numeric;
  }

  private parseNonEmptyString(
    value: unknown,
    field: 'symbol' | 'name',
    contractId: string,
    network: string
  ): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new TokenMetadataError(
        'NOT_A_TOKEN_CONTRACT',
        `Contract ${contractId} returned invalid SEP-41 ${field}() value`,
        { contractId, network }
      );
    }

    return value;
  }
}

export const tokenMetadataService = new TokenMetadataService();
