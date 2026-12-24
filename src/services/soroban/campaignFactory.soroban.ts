import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk"

import type { CampaignChainClient } from "../cairo/campaignFactory.client"

const MAX_I128 = (1n << 127n) - 1n
const CREATE_CAMPAIGN_METHOD = "create_campaign"

type SorobanSubmission = {
  status: "PENDING" | "DUPLICATE" | "ERROR" | "TRY_AGAIN_LATER"
  hash?: string
}

type SorobanTransactionStatus = {
  status: "SUCCESS" | "FAILED" | "NOT_FOUND"
}

export type SorobanRpc = {
  getAccount: (_publicKey: string) => Promise<Account>
  hasContract: (_contractId: string) => Promise<boolean>
  prepareTransaction: (_transaction: Transaction) => Promise<Transaction>
  sendTransaction: (_transaction: Transaction) => Promise<SorobanSubmission>
  getTransaction: (_hash: string) => Promise<SorobanTransactionStatus>
}

export type SorobanDeps = {
  server?: SorobanRpc
  keypair?: Keypair
  maxPollAttempts?: number
  pollIntervalMs?: number
  sleep?: (_milliseconds: number) => Promise<void>
}

const getRequiredEnv = (key: string) => {
  const value = process.env[key]
  if (!value) throw new Error(`Missing required env var: ${key}`)
  return value
}

const createSorobanRpc = (rpcUrl: string): SorobanRpc => {
  const server = new rpc.Server(rpcUrl)
  return {
    getAccount: (publicKey) => server.getAccount(publicKey),
    hasContract: async (contractId) => {
      const { entries } = await server.getLedgerEntries(
        new Contract(contractId).getFootprint(),
      )
      return entries.length > 0
    },
    prepareTransaction: (transaction) => server.prepareTransaction(transaction),
    sendTransaction: async (transaction) => {
      const { status, hash } = await server.sendTransaction(transaction)
      return { status, hash }
    },
    getTransaction: async (hash) => {
      const { status } = await server.getTransaction(hash)
      return { status }
    },
  }
}

const delay = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

export const createSorobanCampaignClient = (
  deps: SorobanDeps = {},
): CampaignChainClient => {
  const rpcUrl = getRequiredEnv("SOROBAN_RPC_URL")
  const networkPassphrase = getRequiredEnv("STELLAR_NETWORK_PASSPHRASE")
  const contractId = getRequiredEnv("SOROBAN_CAMPAIGN_CONTRACT_ID")
  const keypair =
    deps.keypair ?? Keypair.fromSecret(getRequiredEnv("SOROBAN_SECRET_KEY"))
  const server = deps.server ?? createSorobanRpc(rpcUrl)
  const maxPollAttempts = deps.maxPollAttempts ?? 30
  const pollIntervalMs = deps.pollIntervalMs ?? 1000
  const sleep = deps.sleep ?? delay

  return {
    assertContractAccessible: async (address) => {
      if (!(await server.hasContract(address))) {
        throw new Error(`Soroban contract not found: ${address}`)
      }
    },
    createCampaign: async ({ campaignRef, targetAmount, donationToken }) => {
      const amount = BigInt(targetAmount)
      if (amount <= 0n || amount > MAX_I128) {
        throw new Error("Soroban target amount must be a positive i128")
      }

      const account = await server.getAccount(keypair.publicKey())
      const operation = new Contract(contractId).call(
        CREATE_CAMPAIGN_METHOD,
        nativeToScVal(campaignRef, { type: "string" }),
        nativeToScVal(amount, { type: "i128" }),
        new Address(donationToken).toScVal(),
      )
      const transaction = new TransactionBuilder(account, {
        fee: BASE_FEE,
        networkPassphrase,
      })
        .addOperation(operation)
        .setTimeout(30)
        .build()

      const prepared = await server.prepareTransaction(transaction)
      prepared.sign(keypair)

      const submitted = await server.sendTransaction(prepared)
      if (submitted.status !== "PENDING" && submitted.status !== "DUPLICATE") {
        throw new Error(
          `Soroban RPC failed to submit campaign transaction: ${submitted.status}`,
        )
      }
      if (!submitted.hash) {
        throw new Error("Soroban RPC did not return a transaction hash")
      }

      for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
        const result = await server.getTransaction(submitted.hash)
        if (result.status === "SUCCESS") {
          return {
            transactionHash: submitted.hash,
            campaignId: submitted.hash,
          }
        }
        if (result.status === "FAILED") {
          throw new Error(`Soroban campaign transaction failed: ${submitted.hash}`)
        }
        if (attempt + 1 < maxPollAttempts) {
          await sleep(pollIntervalMs)
        }
      }

      throw new Error(
        `Soroban campaign transaction was not confirmed: ${submitted.hash}`,
      )
    },
  }
}
