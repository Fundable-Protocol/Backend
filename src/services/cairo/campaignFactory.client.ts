import { env } from "process"

import { createMockCampaignClient } from "./campaignFactory.mock"
import { createStarknetCampaignClient } from "./campaignFactory.starknet"
import {
  createSorobanCampaignClient,
  type SorobanDeps,
} from "../soroban/campaignFactory.soroban"

export type CreateCampaignOnChainArgs = {
  campaignRef: string
  targetAmount: string
  donationToken: string
}

export type CreateCampaignOnChainResult = {
  transactionHash: string
  campaignId: string
}

export type CampaignChainClient = {
  assertContractAccessible: (_address: string) => Promise<void>
  createCampaign: (_args: CreateCampaignOnChainArgs) => Promise<CreateCampaignOnChainResult>
}

export type CairoCampaignClient = CampaignChainClient

export const createCampaignChainClient = (deps: { soroban?: SorobanDeps } = {}): CampaignChainClient => {
  const backend = env.CHAIN_BACKEND

  if (backend === "soroban") return createSorobanCampaignClient(deps.soroban)
  if (backend === "mock") return createMockCampaignClient()
  if (backend === "starknet") return createStarknetCampaignClient()
  if (backend) throw new Error(`Unsupported CHAIN_BACKEND: ${backend}`)

  const isMock = env.CAIRO_MOCK === "true" || env.CAIRO_MOCK === "1"
  return isMock ? createMockCampaignClient() : createStarknetCampaignClient()
}

export const createCairoCampaignClient = createCampaignChainClient

