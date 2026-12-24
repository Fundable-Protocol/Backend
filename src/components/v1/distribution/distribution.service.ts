import { Decimal } from "decimal.js"
import { IsNull, Not, type Repository } from "typeorm"
import type { DistributionEntity } from "./distribution.entity"
import type { CreateDistributionDto, DistributionResponseDto, UpdateDistributionDto } from "./distribution.dto"
import { DistributionStatus, Network } from "../../../types/enums"
import logger from "../../../utils/logger"
import { ReflectorPriceError, ReflectorPriceService } from "../../../services/stellar/price.service"
import type { WebhookService } from "../../../services/webhook.service"
import { isStellarChain } from "../../../services/stellar/stellarReconciliation.job"

/**
 * Allowed status transitions for distributions.
 * Terminal states (COMPLETED, FAILED, CANCELLED) cannot transition further.
 */
export const VALID_DISTRIBUTION_TRANSITIONS: Record<
  DistributionStatus,
  readonly DistributionStatus[]
> = {
  [DistributionStatus.PENDING]: [
    DistributionStatus.PROCESSING,
    DistributionStatus.COMPLETED,
    DistributionStatus.FAILED,
    DistributionStatus.CANCELLED,
  ],
  [DistributionStatus.PROCESSING]: [
    DistributionStatus.COMPLETED,
    DistributionStatus.FAILED,
    DistributionStatus.CANCELLED,
  ],
  [DistributionStatus.COMPLETED]: [],
  [DistributionStatus.FAILED]: [],
  [DistributionStatus.CANCELLED]: [],
}

export function canTransitionDistributionStatus(
  from: DistributionStatus,
  to: DistributionStatus
): boolean {
  return VALID_DISTRIBUTION_TRANSITIONS[from]?.includes(to) ?? false
}

export class InvalidDistributionTransitionError extends Error {
  public readonly code = "INVALID_DISTRIBUTION_TRANSITION"
  constructor(from: DistributionStatus, to: DistributionStatus) {
    super(`Invalid distribution status transition from '${from}' to '${to}'`)
    this.name = "InvalidDistributionTransitionError"
  }
}

export interface ReconcileDistributionDetails {
  blockNumber?: number | null
  blockTimestamp?: Date | null
  metadata?: Record<string, any> | null
}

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
  constructor(private readonly distributionRepository: Repository<DistributionEntity>, private readonly webhooks?: WebhookService) {}

  async createDistribution(createDistributionDto: CreateDistributionDto): Promise<DistributionResponseDto> {
    try {
      const distributionData = await this.prepareDistributionData(createDistributionDto)

      const distribution = this.distributionRepository.create(distributionData)
      const savedDistribution = await this.distributionRepository.save(distribution)
      await this.webhooks?.emit("distribution.created", { ...this.formatDistributionResponse(savedDistribution) }).catch(() => undefined)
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

      if (
        updateData.status !== undefined &&
        updateData.status !== distribution.status &&
        !canTransitionDistributionStatus(distribution.status, updateData.status)
      ) {
        throw new InvalidDistributionTransitionError(
          distribution.status,
          updateData.status
        )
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

      const previousStatus = distribution.status
      Object.assign(distribution, updatedFields)
      const savedDistribution = await this.distributionRepository.save(distribution)
      if (savedDistribution.status !== previousStatus) {
        await this.webhooks?.emit("distribution.status_changed", { ...this.formatDistributionResponse(savedDistribution), previousStatus }).catch(() => undefined)
      }

      return this.formatDistributionResponse(savedDistribution)
    } catch (error) {
      if (
        error instanceof DistributionNotFoundError ||
        error instanceof InvalidDistributionTransitionError
      ) {
        throw error
      }
      logger.error(`Error updating distribution: ${error instanceof Error ? error.message : String(error)}`)
      throw error instanceof Error ? error : new Error("Failed to update distribution")
    }
  }

  async findProcessingStellarDistributions(limit = 50): Promise<DistributionEntity[]> {
    try {
      const distributions = await this.distributionRepository.find({
        where: {
          status: DistributionStatus.PROCESSING,
          transactionHash: Not(IsNull()),
        },
        order: { createdAt: "ASC" as const },
        take: Math.min(Math.max(limit, 1), 200),
      })

      return distributions.filter(
        (d) =>
          d.status === DistributionStatus.PROCESSING &&
          Boolean(d.transactionHash) &&
          isStellarChain(d.chainName)
      )
    } catch (error) {
      logger.error(
        `Error finding processing Stellar distributions: ${error instanceof Error ? error.message : String(error)}`
      )
      throw new Error("Failed to find processing Stellar distributions")
    }
  }

  /**
   * Atomically transitions a distribution from `processing` to `completed` or `failed`.
   * Uses a conditional update (`WHERE id = :id AND status = 'processing'`) so concurrent
   * reconciliation instances cannot perform double transitions.
   */
  async reconcileDistributionStatus(
    id: string,
    nextStatus: DistributionStatus.COMPLETED | DistributionStatus.FAILED,
    details: ReconcileDistributionDetails = {}
  ): Promise<boolean> {
    if (!canTransitionDistributionStatus(DistributionStatus.PROCESSING, nextStatus)) {
      throw new InvalidDistributionTransitionError(
        DistributionStatus.PROCESSING,
        nextStatus
      )
    }

    const updatePayload: Partial<DistributionEntity> = {
      status: nextStatus,
    }

    if (details.blockNumber !== undefined) {
      updatePayload.blockNumber = details.blockNumber
    }
    if (details.blockTimestamp !== undefined) {
      updatePayload.blockTimestamp = details.blockTimestamp
    }
    if (details.metadata !== undefined) {
      updatePayload.metadata =
        details.metadata === null ? null : this.processMetadata(details.metadata)
    }

    if (typeof this.distributionRepository.createQueryBuilder === "function") {
      const result = await this.distributionRepository
        .createQueryBuilder()
        .update()
        .set(updatePayload)
        .where("id = :id AND status = :expectedStatus", {
          id,
          expectedStatus: DistributionStatus.PROCESSING,
        })
        .execute()

      return (result.affected ?? 0) > 0
    }

    if (typeof this.distributionRepository.update === "function") {
      const result = await this.distributionRepository.update(
        { id, status: DistributionStatus.PROCESSING },
        updatePayload
      )
      return (result.affected ?? 0) > 0
    }

    const existing = await this.distributionRepository.findOne({ where: { id } })
    if (!existing || existing.status !== DistributionStatus.PROCESSING) {
      return false
    }

    Object.assign(existing, updatePayload)
    await this.distributionRepository.save(existing)
    return true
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
