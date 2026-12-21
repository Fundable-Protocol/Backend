import { rpc } from "@stellar/stellar-sdk"
import type { Network } from "../../../types/enums"

export type StellarDistributionNetwork = Network.STELLAR_MAINNET | Network.STELLAR_TESTNET

export interface ReflectorPriceData {
  price: bigint | string | number
  timestamp: bigint | string | number
}

export interface ContractQueryResult<T> {
  result: T
  isReadCall: boolean
}

export type ContractQuery = <T>(
  contractId: string,
  method: string,
  args?: Record<string, unknown>,
) => Promise<ContractQueryResult<T>>

export class ReflectorPriceError extends Error {
  readonly code: "REFLECTOR_NOT_CONFIGURED" | "REFLECTOR_PRICE_UNAVAILABLE" | "REFLECTOR_PRICE_STALE" | "REFLECTOR_INVALID_PRICE" | "REFLECTOR_QUERY_FAILED"

  constructor(code: ReflectorPriceError["code"], message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = "ReflectorPriceError"
    this.code = code
  }
}

interface CachedPrice {
  usdRate: string
  fetchedAt: number
  priceTimestampSeconds: bigint
}

export interface ReflectorPriceServiceOptions {
  env?: NodeJS.ProcessEnv
  now?: () => number
  queryContract?: ContractQuery
}

const parsePositiveInteger = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value.trim() === "") return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ReflectorPriceError("REFLECTOR_NOT_CONFIGURED", `${name} must be a positive integer`)
  }
  return parsed
}

const toBigInt = (value: bigint | string | number, field: string): bigint => {
  try {
    if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("unsafe number")
    return BigInt(value)
  } catch (error) {
    throw new ReflectorPriceError("REFLECTOR_INVALID_PRICE", `Reflector returned an invalid ${field}`, { cause: error })
  }
}

/** Convert a scaled integer into a decimal string without floating-point arithmetic. */
export const formatScaledInteger = (value: bigint, decimals: number): string => {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new ReflectorPriceError("REFLECTOR_INVALID_PRICE", "Reflector returned unsupported price decimals")
  }

  const negative = value < 0n
  const digits = (negative ? -value : value).toString()
  if (decimals === 0) return `${negative ? "-" : ""}${digits}`

  const padded = digits.padStart(decimals + 1, "0")
  const whole = padded.slice(0, -decimals)
  const fraction = padded.slice(-decimals).replace(/0+$/, "")
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`
}

export class ReflectorPriceService {
  private readonly cache = new Map<string, CachedPrice>()
  private readonly env: NodeJS.ProcessEnv
  private readonly now: () => number
  private readonly injectedQuery?: ContractQuery

  constructor(options: ReflectorPriceServiceOptions = {}) {
    this.env = options.env ?? process.env
    this.now = options.now ?? Date.now
    this.injectedQuery = options.queryContract
  }

  async getUsdRate(network: StellarDistributionNetwork, assetContractId: string): Promise<string> {
    if (!/^C[A-Z2-7]{55}$/.test(assetContractId)) {
      throw new ReflectorPriceError("REFLECTOR_INVALID_PRICE", "A valid Stellar token contract address is required")
    }
    const cacheKey = `${network}:${assetContractId}`
    const now = this.now()
    const cacheTtlMs = parsePositiveInteger(this.env.REFLECTOR_PRICE_CACHE_TTL_MS, 15_000, "REFLECTOR_PRICE_CACHE_TTL_MS")
    const maxAgeSeconds = BigInt(
      parsePositiveInteger(this.env.REFLECTOR_PRICE_MAX_AGE_SECONDS, 600, "REFLECTOR_PRICE_MAX_AGE_SECONDS"),
    )
    const nowSeconds = BigInt(Math.floor(now / 1000))
    const cached = this.cache.get(cacheKey)
    if (
      cached &&
      now - cached.fetchedAt < cacheTtlMs &&
      nowSeconds - cached.priceTimestampSeconds <= maxAgeSeconds &&
      cached.priceTimestampSeconds <= nowSeconds + 30n
    ) {
      return cached.usdRate
    }
    if (cached) this.cache.delete(cacheKey)

    const isMainnet = network === "stellar_mainnet"
    const reflectorContractId = isMainnet
      ? this.env.STELLAR_MAINNET_REFLECTOR_CONTRACT_ID
      : this.env.STELLAR_TESTNET_REFLECTOR_CONTRACT_ID
    const rpcUrl = isMainnet
      ? this.env.STELLAR_MAINNET_SOROBAN_RPC_URL
      : this.env.STELLAR_TESTNET_SOROBAN_RPC_URL || this.env.SOROBAN_RPC_URL || "https://soroban-testnet.stellar.org"

    if (!reflectorContractId || !/^C[A-Z2-7]{55}$/.test(reflectorContractId)) {
      throw new ReflectorPriceError("REFLECTOR_NOT_CONFIGURED", `A valid Reflector contract ID is required for ${network}`)
    }
    if (!this.injectedQuery && !rpcUrl) {
      throw new ReflectorPriceError("REFLECTOR_NOT_CONFIGURED", `Soroban RPC URL is missing for ${network}`)
    }

    const query: ContractQuery = this.injectedQuery ?? (async <T>(
      contractId: string,
      method: string,
      args?: Record<string, unknown>,
    ) => {
      const server = new rpc.Server(rpcUrl as string)
      return server.queryContract<T>(contractId, method, args)
    })

    try {
      // Reflector's SEP-40 Asset enum encodes Stellar token contracts as { Stellar: Address }.
      // queryContract executes a read-only simulateTransaction and returns decoded ScVal data.
      const asset = { tag: "Stellar", values: [assetContractId] }
      const [priceResponse, decimalsResponse] = await Promise.all([
        query<ReflectorPriceData | null>(reflectorContractId, "lastprice", { asset }),
        query<number>(reflectorContractId, "decimals"),
      ])

      if (!priceResponse.isReadCall || !decimalsResponse.isReadCall) {
        throw new ReflectorPriceError("REFLECTOR_QUERY_FAILED", "Reflector price methods must be read-only")
      }
      if (priceResponse.result === null || priceResponse.result === undefined) {
        throw new ReflectorPriceError("REFLECTOR_PRICE_UNAVAILABLE", "Reflector has no price for this Stellar asset")
      }

      const rawPrice = toBigInt(priceResponse.result.price, "price")
      const timestamp = toBigInt(priceResponse.result.timestamp, "timestamp")
      const decimals = decimalsResponse.result
      if (rawPrice <= 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
        throw new ReflectorPriceError("REFLECTOR_INVALID_PRICE", "Reflector returned an invalid price or precision")
      }

      if (timestamp > nowSeconds + 30n || nowSeconds - timestamp > maxAgeSeconds) {
        throw new ReflectorPriceError("REFLECTOR_PRICE_STALE", "Reflector price is outside the configured freshness window")
      }

      const usdRate = formatScaledInteger(rawPrice, decimals)
      this.cache.set(cacheKey, { usdRate, fetchedAt: now, priceTimestampSeconds: timestamp })
      return usdRate
    } catch (error) {
      if (error instanceof ReflectorPriceError) throw error
      throw new ReflectorPriceError("REFLECTOR_QUERY_FAILED", "Unable to read the Reflector price feed", { cause: error })
    }
  }

  clearCache(): void {
    this.cache.clear()
  }
}
