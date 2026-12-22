import type { Repository } from 'typeorm';
import { Decimal } from 'decimal.js';
import { ILike, QueryFailedError } from 'typeorm';
import type { FindOptionsWhere } from 'typeorm';

import CampaignEntity from './campaign.entity';
import type AuditLogEntity from '../audit/auditLog.entity';
import type DonationEntity from '../Donation/donation.entity';
import { DonationStatus } from '../../../types/enums';
import type { ListCampaignsQuery } from './campaign.validation';

import WalletEntity from '../wallet/wallet.entity';
import UserEntity from '../user/user.entity';
import type { CairoCampaignClient } from '../../../services/cairo/campaignFactory.client';
import { uuid } from '../../../utils';

export class CampaignNotFoundError extends Error {
    public readonly code = 'CAMPAIGN_NOT_FOUND';
    constructor(message = 'Campaign not found') {
        super(message);
        this.name = 'CampaignNotFoundError';
    }
}

export class CampaignForbiddenError extends Error {
    public readonly code = 'FORBIDDEN';
    constructor(message = 'Only the campaign owner or an admin can update it') {
        super(message);
        this.name = 'CampaignForbiddenError';
    }
}

export type CampaignDonationStats = {
    totalRaised: string;
    donorCount: number;
};

/** Escapes LIKE wildcards so user input is matched literally. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

export class CampaignService {
    constructor(
        private readonly campaignRepository: Repository<CampaignEntity>,
        private readonly auditRepository: Repository<AuditLogEntity>,
        private readonly walletRepository: Repository<WalletEntity>,
        private readonly userRepository: Repository<UserEntity>,
        private readonly cairoClient: CairoCampaignClient,
        private readonly donationRepository?: Repository<DonationEntity>
    ) {}

    /**
     * Lists campaigns with deterministic ordering (newest first, ties broken by
     * campaign_id) so pages never overlap or skip rows.
     */
    async listCampaigns(query: ListCampaignsQuery) {
        const base: FindOptionsWhere<CampaignEntity> = {};
        if (query.user_id) base.userId = query.user_id;
        if (query.donation_token) {
            base.donationToken = ILike(escapeLike(query.donation_token));
        }

        const where: FindOptionsWhere<CampaignEntity>[] = query.search
            ? [
                  {
                      ...base,
                      title: ILike(`%${escapeLike(query.search)}%`),
                  },
                  {
                      ...base,
                      campaignRef: ILike(`%${escapeLike(query.search)}%`),
                  },
              ]
            : [base];

        const [items, total] = await this.campaignRepository.findAndCount({
            where,
            order: { createdAt: 'DESC', campaignId: 'ASC' },
            skip: (query.page - 1) * query.limit,
            take: query.limit,
        });

        return {
            items,
            total,
            page: query.page,
            limit: query.limit,
            totalPages: Math.ceil(total / query.limit),
        };
    }

    async getCampaign(campaignId: string) {
        const campaign = await this.campaignRepository.findOne({
            where: { campaignId },
        });
        if (!campaign) throw new CampaignNotFoundError();

        return { campaign, ...(await this.getDonationStats(campaignId)) };
    }

    /** Totals count confirmed donations only. */
    async getDonationStats(campaignId: string): Promise<CampaignDonationStats> {
        if (!this.donationRepository) {
            throw new Error('Donation repository is not configured');
        }

        const raw = await this.donationRepository
            .createQueryBuilder('donation')
            .select(
                'COALESCE(SUM(CAST(donation.amount AS numeric)), 0)',
                'totalRaised'
            )
            .addSelect('COUNT(DISTINCT donation.donorAddress)', 'donorCount')
            .where('donation.campaignId = :campaignId', { campaignId })
            .andWhere('donation.status = :status', {
                status: DonationStatus.CONFIRMED,
            })
            .getRawOne<{ totalRaised: string; donorCount: string }>();

        return {
            totalRaised: new Decimal(raw?.totalRaised ?? '0').toFixed(),
            donorCount: Number(raw?.donorCount ?? 0),
        };
    }

    /**
     * Updates off-chain metadata. Only the campaign owner or an admin may do
     * so; every effective change is recorded in audit_logs.
     */
    async updateCampaign(args: {
        campaignId: string;
        actorId: string;
        actorIsAdmin: boolean;
        title: string | null;
    }) {
        const { campaignId, actorId, actorIsAdmin, title } = args;

        const campaign = await this.campaignRepository.findOne({
            where: { campaignId },
        });
        if (!campaign) throw new CampaignNotFoundError();

        const isOwner = campaign.userId === actorId;
        if (!isOwner && !actorIsAdmin) throw new CampaignForbiddenError();

        if (campaign.title === title) return campaign;

        const previousTitle = campaign.title;
        campaign.title = title;
        const saved = await this.campaignRepository.save(campaign);

        await this.auditRepository.save(
            this.auditRepository.create({
                userId: actorId,
                action: 'campaign.update',
                entity: 'campaign',
                entityId: campaign.campaignId,
                details: {
                    changes: { title: { from: previousTitle, to: title } },
                    actor: isOwner ? 'owner' : 'admin',
                },
            } as any)
        );

        return saved;
    }

    async createCampaign(args: {
        userId: string;
        walletAddress?: string;
        campaignRef: string;
        targetAmount: string;
        donationToken: string;
        title?: string | null;
    }) {
        const {
            userId,
            walletAddress,
            campaignRef,
            targetAmount,
            donationToken,
            title,
        } = args;

        if (!walletAddress) {
            const error = new Error('Missing wallet address in token claims');
            (error as any).code = 'MISSING_WALLET_ADDRESS';
            throw error;
        }

        const wallet = await this.walletRepository.findOne({
            where: { address: walletAddress },
        });

        if (!wallet) {
            const error = new Error('Wallet not found');
            (error as any).code = 'WALLET_NOT_FOUND';
            throw error;
        }

        const walletBalance = Number.parseFloat(wallet.balance ?? '0');
        if (!Number.isFinite(walletBalance) || walletBalance <= 0) {
            const error = new Error('Insufficient wallet balance for fees');
            (error as any).code = 'INSUFFICIENT_BALANCE';
            throw error;
        }

        // Check for existing reservation (allows resuming on failed blockchain calls)
        const existingReservation = await this.campaignRepository.findOne({
            where: { campaignRef },
        });
        if (existingReservation) {
            if (existingReservation.transactionHash) {
                const dupError = new Error('Duplicate campaign_ref');
                (dupError as any).code = 'DUPLICATE_CAMPAIGN_REF';
                throw dupError;
            }
            // Resume failed reservation: retry blockchain call and update row
            const { transactionHash, campaignId: chainCampaignId } =
                await this.cairoClient.createCampaign({
                    campaignRef,
                    targetAmount,
                    donationToken,
                });
            await this.campaignRepository.update(
                { campaignRef },
                { campaignId: chainCampaignId, transactionHash }
            );
            await this.auditRepository.save(
                this.auditRepository.create({
                    userId,
                    action: 'campaign.create',
                    entity: 'campaign',
                    entityId: chainCampaignId,
                    details: {
                        campaignRef,
                        donationToken,
                        transactionHash,
                    },
                } as any)
            );
            await this.userRepository
                .createQueryBuilder()
                .update()
                .set({
                    campaignCount: () => 'COALESCE(campaign_count, 0) + 1',
                })
                .where('id = :id', { id: userId })
                .execute();
            return {
                ...existingReservation,
                campaignId: chainCampaignId,
                transactionHash,
                status: 'confirmed' as const,
            };
        }

        // Reserve campaign_ref in DB first (unique constraint guards against duplicates)
        const localCampaignId = uuid();
        let campaign: CampaignEntity;
        try {
            campaign = await this.campaignRepository.save(
                this.campaignRepository.create({
                    campaignId: localCampaignId,
                    userId,
                    campaignRef,
                    targetAmount,
                    donationToken,
                    title: title ?? null,
                    transactionHash: null,
                })
            );
        } catch (error: unknown) {
            if (
                (error instanceof QueryFailedError ||
                    (error as any)?.name === 'QueryFailedError') &&
                (error as any).code === '23505'
            ) {
                const dupError = new Error('Duplicate campaign_ref');
                (dupError as any).code = 'DUPLICATE_CAMPAIGN_REF';
                throw dupError;
            }
            throw error;
        }

        const { transactionHash, campaignId: chainCampaignId } =
            await this.cairoClient.createCampaign({
                campaignRef,
                targetAmount,
                donationToken,
            });

        await this.campaignRepository
            .createQueryBuilder()
            .update(CampaignEntity)
            .set({ campaignId: chainCampaignId, transactionHash })
            .where('campaign_id = :id', { id: localCampaignId })
            .execute();

        await this.auditRepository.save(
            this.auditRepository.create({
                userId,
                action: 'campaign.create',
                entity: 'campaign',
                entityId: chainCampaignId,
                details: {
                    campaignRef,
                    donationToken,
                    transactionHash,
                },
            } as any)
        );

        await this.userRepository
            .createQueryBuilder()
            .update()
            .set({ campaignCount: () => 'COALESCE(campaign_count, 0) + 1' })
            .where('id = :id', { id: userId })
            .execute();

        return {
            ...campaign,
            campaignId: chainCampaignId,
            transactionHash,
            status: 'confirmed' as const,
        };
    }
}
