import { Decimal } from "decimal.js"
import type { Repository, QueryFailedError } from "typeorm"

import FeeConfigEntity from "./feeConfig.entity"
import type { AuditLogEntity } from "../audit/auditLog.entity"
import { uuid } from "../../../utils"
import logger from "../../../utils/logger"
import { AppDataSource } from "../../../config/persistence/data-source"

export class FeeConfigService {
  constructor(private readonly feeConfigRepository: Repository<FeeConfigEntity>) {}

  async findAll(
    filters?: { network?: string; chainId?: string; chainName?: string }
  ): Promise<FeeConfigEntity[]> {
    const where: any = {}

    if (filters?.network) {
      where.network = filters.network
    }
    if (filters?.chainId) {
      where.chainId = filters.chainId
    }
    if (filters?.chainName) {
      where.chainName = filters.chainName
    }

    return this.feeConfigRepository.find({
      where,
      order: { createdAt: "DESC" },
    })
  }

  async findOne(id: string): Promise<FeeConfigEntity | null> {
    return this.feeConfigRepository.findOne({ where: { id } })
  }

  async findByNetworkAndChain(
    network: string,
    chainId: string
  ): Promise<FeeConfigEntity | null> {
    return this.feeConfigRepository.findOne({
      where: { network, chainId },
    })
  }

  async create(
    chainName: string,
    network: string,
    chainId: string,
    amount: string
  ): Promise<FeeConfigEntity> {
    const existing = await this.findByNetworkAndChain(network, chainId)
    if (existing) {
      throw new Error("Duplicate fee config for this network and chainId")
    }

    const feeConfig = this.feeConfigRepository.create({
      id: uuid(),
      chainName,
      network,
      chainId,
      amount: new Decimal(amount).toString(),
    })

    try {
      const saved = await this.feeConfigRepository.save(feeConfig)
      await this.auditLog({
        userId: "admin",
        action: "fee_config.create",
        entity: "fee_config",
        entityId: saved.id,
        details: { chainName, network, chainId, amount: saved.amount },
      })
      return saved
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error as any).code === "23505"
      ) {
        const dupError = new Error("Duplicate fee config entry")
        (dupError as any).code = "DUPLICATE_FEE_CONFIG"
        throw dupError
      }
      throw error
    }
  }

  async update(
    id: string,
    chainName: string,
    network: string,
    chainId: string,
    amount: string
  ): Promise<FeeConfigEntity> {
    const feeConfig = await this.findOne(id)
    if (!feeConfig) {
      throw new Error("Fee config not found")
    }

    feeConfig.chainName = chainName
    feeConfig.network = network
    feeConfig.chainId = chainId
    feeConfig.amount = new Decimal(amount).toString()

    try {
      const saved = await this.feeConfigRepository.save(feeConfig)
      await this.auditLog({
        userId: "admin",
        action: "fee_config.update",
        entity: "fee_config",
        entityId: saved.id,
        details: {
          chainName,
          network,
          chainId,
          amount: saved.amount,
        },
      })
      return saved
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error as any).code === "23505"
      ) {
        const dupError = new Error("Duplicate fee config entry")
        (dupError as any).code = "DUPLICATE_FEE_CONFIG"
        throw dupError
      }
      throw error
    }
  }

  async delete(id: string): Promise<void> {
    const feeConfig = await this.findOne(id)
    if (!feeConfig) {
      throw new Error("Fee config not found")
    }

    await this.auditLog({
      userId: "admin",
      action: "fee_config.delete",
      entity: "fee_config",
      entityId: feeConfig.id,
      details: {
        chainName: feeConfig.chainName,
        network: feeConfig.network,
        chainId: feeConfig.chainId,
        amount: feeConfig.amount,
      },
    })

    await this.feeConfigRepository.remove(feeConfig)
  }

  private async auditLog(details: {
    userId: string
    action: string
    entity: string
    entityId: string
    details: Record<string, any>
  }): Promise<void> {
    // Direct database insert for audit log since we may not have the repository injected
    const auditRepo = AppDataSource.getRepository(AuditLogEntity)
    await auditRepo.save({
      auditId: uuid(),
      userId: details.userId,
      action: details.action,
      entity: details.entity,
      entityId: details.entityId,
      details: details.details,
    })
  }
}