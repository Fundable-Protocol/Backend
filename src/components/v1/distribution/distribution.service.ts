import { Decimal } from "decimal.js"
import type { Repository } from "typeorm"
import type { DistributionEntity } from "./distribution.entity"
import type { CreateDistributionDto, DistributionResponseDto, UpdateDistributionDto } from "./distribution.dto"
import { DistributionStatus, Network } from "../../../types/enums"
import logger from "../../../utils/logger"
import { ReflectorPriceError, ReflectorPriceService } from "../../../services/stellar/price.service"

export class DistributionNotFoundError extends Error {
  public readonly code = "DISTRIBUTION_NOT_FOUND"
  constructor(message = "Distribution not found") {
    super(message)
    this.name = "DistributionNotFoundError"
  }
}

type StellarNetwork = Network.STELLAR_MAINNET | Network.STELLAR_TESTNET
type UsdRateProvider = Pick<ReflectorPriceService, "getUsdRate">

const isStellarNetwork = (network: Network | undefined): network is StellarNetwork =>
  network === Network.STELLAR_MAINNET || network === Network.STELLAR_TESTNET

const materiallyDifferent = (clientRate: string, serverRate: string): boolean => {
  try {
    const client = new Decimal(clientRate)
    const server = new Decimal(serverRate)
    if (server.isZero()) return !client.isZero()
    return client.minus(server).abs().div(server.abs()).greaterThan("0.01")
  } catch {
    return true
  }
}

export class DistributionService {
  constructor(
    private readonly distributionRepository: Repository<DistributionEntity>,
    private readonly priceService: UsdRateProvider = new ReflectorPriceService(),
  ) {}

  async createDistribution(createDistributionDto: CreateDistributionDto): Promise<DistributionResponseDto> {
    try {
      const distributionData = await this.prepareDistributionData(createDistributionDto)

      const distribution = this.distributionRepository.create(distributionData)
      const savedDistribution = await this.distributionRepository.save(distribution)

      return this.formatDistributionResponse(savedDistribution)
    } catch (error) {
      logger.error(`Error creating distribution: ${error instanceof Error ? error.message : String(error)}`)
      throw new Error("Failed to create distribution")
    }
  }

  async updateDistribution(id: string, updateData: UpdateDistributionDto): Promise<DistributionResponseDto> {
    try {
      const distribution = await this.distributionRepository.findOne({ where: { id } })
      if (!distribution) {
        throw new DistributionNotFoundError()
      }

      const updatedFields: Partial<DistributionEntity> = { ...updateData }

      const effectiveNetwork = updateData.network ?? distribution.network
      if (updateData.userAddress !== undefined) {
        updatedFields.userAddress = isStellarNetwork(effectiveNetwork) ? updateData.userAddress : updateData.userAddress.toLowerCase()
      }
      if (updateData.tokenAddress !== undefined) {
        updatedFields.tokenAddress = isStellarNetwork(effectiveNetwork) ? updateData.tokenAddress : updateData.tokenAddress.toLowerCase()
      }
      if (updateData.tokenSymbol !== undefined) {
        updatedFields.tokenSymbol = updateData.tokenSymbol.toUpperCase()
      }

      if (isStellarNetwork(effectiveNetwork) && (updateData.network !== undefined || updateData.tokenAddress !== undefined || updateData.totalAmount !== undefined || updateData.usdRate !== undefined)) {
        const tokenAddress = updateData.tokenAddress ?? distribution.tokenAddress
        const totalAmount = updateData.totalAmount ?? distribution.totalAmount
        try {
          const serverRate = await this.priceService.getUsdRate(effectiveNetwork, tokenAddress)
          if (updateData.usdRate && materiallyDifferent(updateData.usdRate, serverRate)) {
            logger.warn("Ignoring materially different client-supplied USD rate for Stellar distribution update", {
              network: effectiveNetwork,
              tokenAddress,
            })
          }
          updatedFields.usdRate = serverRate
          updatedFields.totalUsdAmount = this.calculateTotalUsdAmount(totalAmount, serverRate)
        } catch (error) {
          logger.warn("Updating Stellar distribution without USD valuation because Reflector price is unavailable", {
            code: error instanceof ReflectorPriceError ? error.code : "REFLECTOR_QUERY_FAILED",
            network: effectiveNetwork,
            tokenAddress,
          })
          updatedFields.usdRate = "0"
          updatedFields.totalUsdAmount = "0"
        }
      } else if (updateData.totalAmount || updateData.usdRate) {
        const totalAmount = updateData.totalAmount ?? distribution.totalAmount
        const usdRate = updateData.usdRate ?? distribution.usdRate
        updatedFields.totalUsdAmount = this.calculateTotalUsdAmount(totalAmount, usdRate)
      }

      if (updateData.metadata === null) {
        updatedFields.metadata = null
      } else if (updateData.metadata !== undefined) {
        updatedFields.metadata = this.processMetadata(updateData.metadata)
      }

      Object.assign(distribution, updatedFields)
      const savedDistribution = await this.distributionRepository.save(distribution)

      return this.formatDistributionResponse(savedDistribution)
    } catch (error) {
      if (error instanceof DistributionNotFoundError) {
        throw error
      }
      logger.error(`Error updating distribution: ${error instanceof Error ? error.message : String(error)}`)
      throw error instanceof Error ? error : new Error("Failed to update distribution")
    }
  }

  async listDistributions(limit = 50): Promise<DistributionResponseDto[]> {
    try {
      const distributions = await this.distributionRepository.find({
        order: { createdAt: "DESC" as const },
        take: Math.min(Math.max(limit, 1), 200),
      })

      return distributions.map((d) => this.formatDistributionResponse(d))
    } catch (error) {
      logger.error(`Error listing distributions: ${error instanceof Error ? error.message : String(error)}`)
      throw new Error("Failed to list distributions")
    }
  }

  private async prepareDistributionData(data: CreateDistributionDto): Promise<Partial<DistributionEntity>> {
    const network = data.network || Network.MAINNET
    const distributionData: Partial<DistributionEntity> = {
      userAddress: isStellarNetwork(network) ? data.userAddress : data.userAddress.toLowerCase(),
      tokenAddress: isStellarNetwork(network) ? data.tokenAddress : data.tokenAddress.toLowerCase(),
      tokenSymbol: data.tokenSymbol.toUpperCase(),
      tokenDecimals: data.tokenDecimals,
      totalAmount: data.totalAmount,
      feeAmount: data.feeAmount,
      totalRecipients: data.totalRecipients,
      distributionType: data.distributionType,
      chainName: data.chainName || "",
      status: DistributionStatus.PENDING,
      network,
      transactionHash: null,
      blockNumber: null,
      blockTimestamp: null,
    }

    if (isStellarNetwork(network)) {
      // Never trust the client-provided USD rate for Stellar distributions.
      try {
        const serverRate = await this.priceService.getUsdRate(network, data.tokenAddress)
        if (data.usdRate && materiallyDifferent(data.usdRate, serverRate)) {
          logger.warn("Ignoring materially different client-supplied USD rate for Stellar distribution", {
            network,
            tokenAddress: data.tokenAddress,
          })
        }
        distributionData.usdRate = serverRate
        distributionData.totalUsdAmount = this.calculateTotalUsdAmount(data.totalAmount, serverRate)
      } catch (error) {
        if (error instanceof ReflectorPriceError) {
          logger.warn("Creating Stellar distribution without USD valuation because Reflector price is unavailable", {
            code: error.code,
            network,
            tokenAddress: data.tokenAddress,
          })
        } else {
          logger.warn("Creating Stellar distribution without USD valuation because the price lookup failed", {
            network,
            tokenAddress: data.tokenAddress,
          })
        }
        distributionData.usdRate = "0"
        distributionData.totalUsdAmount = "0"
      }
    } else if (data.usdRate) {
      distributionData.usdRate = data.usdRate
      distributionData.totalUsdAmount = this.calculateTotalUsdAmount(data.totalAmount, data.usdRate)
    } else {
      distributionData.usdRate = "0"
      distributionData.totalUsdAmount = "0"
    }

    if (data.metadata) {
      distributionData.metadata = this.processMetadata(data.metadata)
    }

    return distributionData
  }

  private calculateTotalUsdAmount(totalAmount: string, usdRate: string): string {
    try {
      const amount = new Decimal(totalAmount)
      const rate = new Decimal(usdRate)
      return amount.mul(rate).toString()
    } catch (error) {
      logger.warn(`Error calculating total USD amount: ${error instanceof Error ? error.message : String(error)}`)
      return "0"
    }
  }

  private processMetadata(metadata: Record<string, any>): Record<string, any> {
    const processedMetadata = { ...metadata }
    delete (processedMetadata as any).__proto__
    delete (processedMetadata as any).constructor
    return processedMetadata
  }

  public formatDistributionResponse(distribution: DistributionEntity): DistributionResponseDto {
    return {
      id: distribution.id,
      userAddress: distribution.userAddress,
      transactionHash: distribution.transactionHash,
      tokenAddress: distribution.tokenAddress,
      tokenSymbol: distribution.tokenSymbol,
      tokenDecimals: distribution.tokenDecimals,
      totalAmount: distribution.totalAmount,
      feeAmount: distribution.feeAmount,
      usdRate: distribution.usdRate,
      totalUsdAmount: distribution.totalUsdAmount,
      totalRecipients: distribution.totalRecipients,
      distributionType: distribution.distributionType,
      chainName: distribution.chainName,
      status: distribution.status,
      blockNumber: distribution.blockNumber,
      blockTimestamp: distribution.blockTimestamp,
      network: distribution.network,
      createdAt: distribution.createdAt,
      metadata: distribution.metadata,
    }
  }
}
