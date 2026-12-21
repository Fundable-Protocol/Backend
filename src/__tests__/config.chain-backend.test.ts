import test from "node:test"
import assert from "node:assert/strict"
import { Keypair } from "@stellar/stellar-sdk"

const requiredApiEnv = {
  DATABASE_URL: "postgres://user:password@localhost:5432/fundable",
  DATABASE_PORT: "5432",
  JWT_SECRET: "test_jwt_secret_at_least_32_characters",
  HASH_PEPPER: "test_hash_pepper_at_least_16",
  CHAIN_BACKEND: "mock",
} satisfies NodeJS.ProcessEnv

Object.assign(process.env, requiredApiEnv)

test("Soroban configuration is optional for other chain backends", async () => {
  const { validateConfig } = await import("../config")
  const result = validateConfig({
    ...requiredApiEnv,
    CHAIN_BACKEND: "starknet",
    SOROBAN_RPC_URL: "not-a-url",
  })

  assert.equal(result.success, true)
})

test("Soroban configuration requires its RPC, network, key, and contract only in Soroban mode", async () => {
  const { validateConfig } = await import("../config")
  const missing = validateConfig({
    ...requiredApiEnv,
    CHAIN_BACKEND: "soroban",
  })
  assert.equal(missing.success, false)

  const configured = validateConfig({
    ...requiredApiEnv,
    CHAIN_BACKEND: "soroban",
    SOROBAN_RPC_URL: "https://soroban-testnet.stellar.org",
    STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
    SOROBAN_SECRET_KEY: Keypair.random().secret(),
    SOROBAN_CAMPAIGN_CONTRACT_ID:
      "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
  })
  assert.equal(configured.success, true)
})
