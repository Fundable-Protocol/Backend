import test from "node:test"
import assert from "node:assert/strict"

import { Account, Keypair } from "@stellar/stellar-sdk"
import { createCampaignChainClient } from "../services/cairo/campaignFactory.client"
import {
  createSorobanCampaignClient,
  type SorobanRpc,
} from "../services/soroban/campaignFactory.soroban"

const REQUIRED_ENV: Record<string, string> = {
  SOROBAN_RPC_URL: "https://soroban-testnet.stellar.org",
  STELLAR_NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  SOROBAN_CAMPAIGN_CONTRACT_ID:
    "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
}

function setEnv(overrides: Record<string, string | undefined>) {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  return previous
}

function restoreEnv(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

function makeServer(
  keypair: Keypair,
  overrides: Partial<SorobanRpc> = {},
): SorobanRpc {
  return {
    getAccount: async () => new Account(keypair.publicKey(), "1"),
    hasContract: async () => true,
    prepareTransaction: async (transaction) => transaction,
    sendTransaction: async () => ({ status: "PENDING", hash: "soroban-tx-hash" }),
    getTransaction: async () => ({ status: "SUCCESS" }),
    ...overrides,
  }
}

test("Soroban client simulates, submits, and confirms a campaign transaction", async () => {
  const keypair = Keypair.random()
  const calls: string[] = []
  const previous = setEnv(REQUIRED_ENV)

  try {
    const client = createSorobanCampaignClient({
      keypair,
      pollIntervalMs: 0,
      server: makeServer(keypair, {
        getAccount: async (publicKey) => {
          calls.push(`account:${publicKey}`)
          return new Account(publicKey, "1")
        },
        prepareTransaction: async (transaction) => {
          calls.push("simulate")
          return transaction
        },
        sendTransaction: async () => {
          calls.push("submit")
          return { status: "PENDING", hash: "soroban-tx-hash" }
        },
        getTransaction: async () => {
          calls.push("confirm")
          return { status: "SUCCESS" }
        },
      }),
    })

    const result = await client.createCampaign({
      campaignRef: "ABCDE",
      targetAmount: "123",
      donationToken:
        "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
    })

    assert.deepEqual(calls, [
      `account:${keypair.publicKey()}`,
      "simulate",
      "submit",
      "confirm",
    ])
    assert.deepEqual(result, {
      transactionHash: "soroban-tx-hash",
      campaignId: "soroban-tx-hash",
    })
  } finally {
    restoreEnv(previous)
  }
})

test("CHAIN_BACKEND=soroban routes campaign creation to the Soroban client", async () => {
  const keypair = Keypair.random()
  const previous = setEnv({ ...REQUIRED_ENV, CHAIN_BACKEND: "soroban" })

  try {
    const client = createCampaignChainClient({
      soroban: {
        keypair,
        server: makeServer(keypair),
      },
    })
    const result = await client.createCampaign({
      campaignRef: "ABCDE",
      targetAmount: "123",
      donationToken:
        "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
    })

    assert.equal(result.transactionHash, "soroban-tx-hash")
    assert.equal(result.campaignId, "soroban-tx-hash")
  } finally {
    restoreEnv(previous)
  }
})

test("Soroban client does not submit when RPC simulation fails", async () => {
  const keypair = Keypair.random()
  let submissions = 0
  const previous = setEnv(REQUIRED_ENV)

  try {
    const client = createSorobanCampaignClient({
      keypair,
      server: makeServer(keypair, {
        prepareTransaction: async () => {
          throw new Error("simulation failed")
        },
        sendTransaction: async () => {
          submissions += 1
          return { status: "PENDING", hash: "should-not-submit" }
        },
      }),
    })

    await assert.rejects(
      () =>
        client.createCampaign({
          campaignRef: "ABCDE",
          targetAmount: "123",
          donationToken:
            "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
        }),
      { message: "simulation failed" },
    )
    assert.equal(submissions, 0)
  } finally {
    restoreEnv(previous)
  }
})

test("Soroban client reports RPC submission failures", async () => {
  const keypair = Keypair.random()
  const previous = setEnv(REQUIRED_ENV)

  try {
    const client = createSorobanCampaignClient({
      keypair,
      server: makeServer(keypair, {
        sendTransaction: async () => ({ status: "ERROR" }),
      }),
    })

    await assert.rejects(
      () =>
        client.createCampaign({
          campaignRef: "ABCDE",
          targetAmount: "123",
          donationToken:
            "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
        }),
      /failed to submit campaign transaction/,
    )
  } finally {
    restoreEnv(previous)
  }
})

test("Soroban client rejects an unconfirmed transaction after the poll limit", async () => {
  const keypair = Keypair.random()
  const previous = setEnv(REQUIRED_ENV)

  try {
    const client = createSorobanCampaignClient({
      keypair,
      maxPollAttempts: 1,
      server: makeServer(keypair, {
        getTransaction: async () => ({ status: "NOT_FOUND" }),
      }),
    })

    await assert.rejects(
      () =>
        client.createCampaign({
          campaignRef: "ABCDE",
          targetAmount: "123",
          donationToken:
            "CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5",
        }),
      /was not confirmed/,
    )
  } finally {
    restoreEnv(previous)
  }
})

test("Soroban client verifies the configured contract exists", async () => {
  const keypair = Keypair.random()
  const previous = setEnv(REQUIRED_ENV)

  try {
    const client = createSorobanCampaignClient({
      keypair,
      server: makeServer(keypair, { hasContract: async () => false }),
    })
    await assert.rejects(
      () => client.assertContractAccessible(REQUIRED_ENV.SOROBAN_CAMPAIGN_CONTRACT_ID),
      /Soroban contract not found/,
    )
  } finally {
    restoreEnv(previous)
  }
})

