export type StellarNetworkName =
    | 'mainnet'
    | 'testnet'
    | 'futurenet'
    | 'standalone'
    | 'custom';

export interface NetworkStatus {
    network: StellarNetworkName;
    passphrase: string;
    latestLedger: number;
    protocolVersion: number;
}

export interface SorobanNetworkStatusOptions {
    rpcUrl?: string;
    cacheTtlMs?: number;
    timeoutMs?: number;
    fetchFn?: typeof fetch;
    now?: () => number;
}

interface JsonRpcError {
    code?: number;
    message?: string;
}

interface JsonRpcResponse<T> {
    jsonrpc?: string;
    id?: number | string;
    result?: T;
    error?: JsonRpcError;
}

interface GetNetworkResult {
    passphrase?: unknown;
    protocolVersion?: unknown;
}

interface GetLatestLedgerResult {
    sequence?: unknown;
    protocolVersion?: unknown;
}

export const DEFAULT_SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_CACHE_TTL_MS = 5_000;
export const DEFAULT_RPC_TIMEOUT_MS = 5_000;

const NETWORK_PASSPHRASE_MAP: Record<string, StellarNetworkName> = {
    'Public Global Stellar Network ; September 2015': 'mainnet',
    'Test SDF Network ; September 2015': 'testnet',
    'Test SDF Future Network ; October 2022': 'futurenet',
    'Standalone Network ; February 2017': 'standalone',
};

export class SorobanRpcUnavailableError extends Error {
    public readonly causeError?: unknown;

    constructor(message: string, causeError?: unknown) {
        super(message);
        this.name = 'SorobanRpcUnavailableError';
        this.causeError = causeError;
    }
}

export const resolveStellarNetworkName = (
    passphrase: string
): StellarNetworkName => {
    return NETWORK_PASSPHRASE_MAP[passphrase] ?? 'custom';
};

const parsePositiveInt = (
    raw: string | undefined,
    fallback: number
): number => {
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

export class SorobanNetworkStatusService {
    private readonly rpcUrl: string;
    private readonly cacheTtlMs: number;
    private readonly timeoutMs: number;
    private readonly fetchFn: typeof fetch;
    private readonly now: () => number;

    private cached: { value: NetworkStatus; expiresAt: number } | null = null;
    private inFlight: Promise<NetworkStatus> | null = null;

    constructor(options: SorobanNetworkStatusOptions = {}) {
        this.rpcUrl =
            options.rpcUrl?.trim() ||
            process.env.SOROBAN_RPC_URL?.trim() ||
            DEFAULT_SOROBAN_RPC_URL;
        this.cacheTtlMs =
            options.cacheTtlMs ??
            parsePositiveInt(
                process.env.NETWORK_STATUS_CACHE_TTL_MS,
                DEFAULT_CACHE_TTL_MS
            );
        this.timeoutMs =
            options.timeoutMs ??
            parsePositiveInt(
                process.env.SOROBAN_RPC_TIMEOUT_MS,
                DEFAULT_RPC_TIMEOUT_MS
            );
        this.fetchFn = options.fetchFn ?? globalThis.fetch;
        this.now = options.now ?? (() => Date.now());
    }

    public clearCache(): void {
        this.cached = null;
        this.inFlight = null;
    }

    public async getStatus(): Promise<NetworkStatus> {
        const currentTime = this.now();
        if (this.cached && currentTime < this.cached.expiresAt) {
            return this.cached.value;
        }

        if (this.inFlight) {
            return this.inFlight;
        }

        this.inFlight = this.fetchStatusFromRpc()
            .then((status) => {
                this.cached = {
                    value: status,
                    expiresAt: this.now() + this.cacheTtlMs,
                };
                return status;
            })
            .finally(() => {
                this.inFlight = null;
            });

        return this.inFlight;
    }

    private async callRpc<T>(method: string, id: number): Promise<T> {
        let response: Response;
        try {
            response = await this.fetchFn(this.rpcUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id,
                    method,
                }),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
        } catch (error) {
            const detail =
                error instanceof Error ? error.message : 'Network error';
            throw new SorobanRpcUnavailableError(
                `Failed to reach Soroban RPC (${method}): ${detail}`,
                error
            );
        }

        if (!response.ok) {
            throw new SorobanRpcUnavailableError(
                `Soroban RPC (${method}) returned HTTP ${response.status}`
            );
        }

        let payload: JsonRpcResponse<T>;
        try {
            payload = (await response.json()) as JsonRpcResponse<T>;
        } catch (error) {
            throw new SorobanRpcUnavailableError(
                `Soroban RPC (${method}) returned invalid JSON`,
                error
            );
        }

        if (payload.error) {
            throw new SorobanRpcUnavailableError(
                `Soroban RPC (${method}) error: ${payload.error.message ?? 'Unknown RPC error'}`
            );
        }

        if (!payload.result || typeof payload.result !== 'object') {
            throw new SorobanRpcUnavailableError(
                `Soroban RPC (${method}) returned an empty result`
            );
        }

        return payload.result;
    }

    private async fetchStatusFromRpc(): Promise<NetworkStatus> {
        const [networkResult, latestLedgerResult] = await Promise.all([
            this.callRpc<GetNetworkResult>('getNetwork', 1),
            this.callRpc<GetLatestLedgerResult>('getLatestLedger', 2),
        ]);

        const passphrase = networkResult.passphrase;
        if (typeof passphrase !== 'string' || passphrase.trim().length === 0) {
            throw new SorobanRpcUnavailableError(
                'Soroban RPC getNetwork response is missing passphrase'
            );
        }

        const latestLedger = latestLedgerResult.sequence;
        if (
            typeof latestLedger !== 'number' ||
            !Number.isInteger(latestLedger) ||
            latestLedger < 0
        ) {
            throw new SorobanRpcUnavailableError(
                'Soroban RPC getLatestLedger response is missing valid sequence'
            );
        }

        const rawProtocolVersion =
            latestLedgerResult.protocolVersion ?? networkResult.protocolVersion;
        if (
            typeof rawProtocolVersion !== 'number' ||
            !Number.isInteger(rawProtocolVersion) ||
            rawProtocolVersion < 0
        ) {
            throw new SorobanRpcUnavailableError(
                'Soroban RPC response is missing valid protocolVersion'
            );
        }

        return {
            network: resolveStellarNetworkName(passphrase),
            passphrase,
            latestLedger,
            protocolVersion: rawProtocolVersion,
        };
    }
}

export const sorobanNetworkStatusService = new SorobanNetworkStatusService();
