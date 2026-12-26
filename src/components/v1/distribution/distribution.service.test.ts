import assert from "node:assert/strict"
import test from "node:test"
import type { Repository } from "typeorm"
import { DistributionType, Network } from "../../../types/enums"
import type { DistributionEntity } from "./distribution.entity"
import { DistributionService } from "./distribution.service"
import { ReflectorPriceError } from "../../../services/stellar/price.service"

const input = {
  userAddress: `G${"A".repeat(55)}`,
  tokenAddress: `C${"B".repeat(55)}`,
  tokenSymbol: "USDC",
  tokenDecimals: 7,
  totalAmount: "10",
  feeAmount: "0",
  totalRecipients: 1,
  distributionType: DistributionType.AIRDROP,
  network: Network.STELLAR_TESTNET,
  usdRate: "999",
}

const createRepository = () => {
  let saved: Partial<DistributionEntity> | undefined
  const repository = {
    create: (data: Partial<DistributionEntity>) => data,
    save: async (data: Partial<DistributionEntity>) => {
      saved = { ...data, id: "distribution-id" }
      return saved
    },
    findOne: async () => null,
    find: async () => [],
  } as unknown as Repository<DistributionEntity>
  return { repository, getSaved: () => saved }
}

test("uses the server-side Reflector rate instead of the client rate for Stellar distributions", async () => {
  const { repository, getSaved } = createRepository()
  const service = new DistributionService(repository, { getUsdRate: async () => "1.25" })

  await service.createDistribution(input)
  assert.equal(getSaved()?.usdRate, "1.25")
  assert.equal(getSaved()?.totalUsdAmount, "12.5")
})

test("creates a Stellar distribution without USD valuation when Reflector price is unavailable", async () => {
  const { repository, getSaved } = createRepository()
  const service = new DistributionService(repository, {
    getUsdRate: async () => {
      throw new ReflectorPriceError("REFLECTOR_PRICE_STALE", "stale")
    },
  })

  await service.createDistribution(input)
  assert.equal(getSaved()?.usdRate, "0")
  assert.equal(getSaved()?.totalUsdAmount, "0")
})
