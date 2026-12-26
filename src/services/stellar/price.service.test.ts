import assert from "node:assert/strict"
import test from "node:test"
import { Network } from "../../types/enums"
import {
  formatScaledInteger,
  ReflectorPriceError,
  ReflectorPriceService,
  type ContractQuery,
} from "./price.service"

const reflectorId = `C${"A".repeat(55)}`
const assetId = `C${"B".repeat(55)}`

const createQuery = (price: bigint | null, timestamp = 1_800_000_000n, decimals = 7) => {
  let calls = 0
  const query: ContractQuery = async <T>(_contractId: string, method: string) => {
    calls += 1
    return {
      result: (method === "lastprice" ? (price === null ? null : { price, timestamp }) : decimals) as T,
      isReadCall: true,
    }
  }
  return { query, getCalls: () => calls }
}

test("formats scaled oracle integers without floating-point arithmetic", () => {
  assert.equal(formatScaledInteger(1234567890n, 7), "123.456789")
  assert.equal(formatScaledInteger(10000000n, 7), "1")
  assert.equal(formatScaledInteger(42n, 7), "0.0000042")
})

test("reads and caches a fresh Reflector price", async () => {
  const mock = createQuery(1234567890n)
  const service = new ReflectorPriceService({
    env: {
      STELLAR_TESTNET_REFLECTOR_CONTRACT_ID: reflectorId,
      STELLAR_TESTNET_SOROBAN_RPC_URL: "https://soroban-testnet.stellar.org",
      REFLECTOR_PRICE_CACHE_TTL_MS: "15000",
      REFLECTOR_PRICE_MAX_AGE_SECONDS: "600",
    },
    now: () => 1_800_000_010_000,
    queryContract: mock.query,
  })

  assert.equal(await service.getUsdRate(Network.STELLAR_TESTNET, assetId), "123.456789")
  assert.equal(await service.getUsdRate(Network.STELLAR_TESTNET, assetId), "123.456789")
  assert.equal(mock.getCalls(), 2)
})

test("returns a typed error when the oracle has no price", async () => {
  const mock = createQuery(null)
  const service = new ReflectorPriceService({
    env: { STELLAR_TESTNET_REFLECTOR_CONTRACT_ID: reflectorId },
    now: () => 1_800_000_010_000,
    queryContract: mock.query,
  })

  await assert.rejects(
    service.getUsdRate(Network.STELLAR_TESTNET, assetId),
    (error: unknown) => error instanceof ReflectorPriceError && error.code === "REFLECTOR_PRICE_UNAVAILABLE",
  )
})

test("returns a typed error when the oracle price is stale", async () => {
  const mock = createQuery(123n, 1_800_000_000n)
  const service = new ReflectorPriceService({
    env: {
      STELLAR_TESTNET_REFLECTOR_CONTRACT_ID: reflectorId,
      REFLECTOR_PRICE_MAX_AGE_SECONDS: "30",
    },
    now: () => 1_800_000_100_000,
    queryContract: mock.query,
  })

  await assert.rejects(
    service.getUsdRate(Network.STELLAR_TESTNET, assetId),
    (error: unknown) => error instanceof ReflectorPriceError && error.code === "REFLECTOR_PRICE_STALE",
  )
})

test("does not serve a cached price after it crosses the staleness window", async () => {
  const mock = createQuery(1234567890n)
  let now = 1_800_000_010_000
  const service = new ReflectorPriceService({
    env: {
      STELLAR_TESTNET_REFLECTOR_CONTRACT_ID: reflectorId,
      REFLECTOR_PRICE_CACHE_TTL_MS: "15000",
      REFLECTOR_PRICE_MAX_AGE_SECONDS: "15",
    },
    now: () => now,
    queryContract: mock.query,
  })

  assert.equal(await service.getUsdRate(Network.STELLAR_TESTNET, assetId), "123.456789")
  now += 7_000
  await assert.rejects(
    service.getUsdRate(Network.STELLAR_TESTNET, assetId),
    (error: unknown) => error instanceof ReflectorPriceError && error.code === "REFLECTOR_PRICE_STALE",
  )
  assert.equal(mock.getCalls(), 4)
})
