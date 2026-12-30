import { Decimal } from 'decimal.js';
import type { Repository, SelectQueryBuilder } from 'typeorm';
import type { DonationEntity } from './donation.entity';
import type { CampaignEntity } from '../campaign/campaign.entity';
import type {
    CreateDonationInput,
    ListDonationsQuery,
} from './donation.validation';
import type {
    CampaignProgressDto,
    DonationResponseDto,
    PaginatedResponse,
    DonationStatsDto,
} from './donation.dto';
import { DonationStatus } from '../../../types/enums';
import { normalizeStellarAddress } from '../../../utils/stellar';
import type { WebhookService } from '../../../services/webhook.service';
import type UserEntity from '../user/user.entity';
import type { DonationTxVerifier } from './donation.verifier';
import { mailer } from '../../../services/email/mailer';
import type {
    CampaignMilestone,
    DonationReceipt,
} from '../../../services/email/mailer';
import { logError, logWarn } from '../../../utils/logger';

const SORT_FIELD_MAP: Record<string, string> = {
    created_at: 'donation.createdAt',
    amount: 'donation.amount',
    status: 'donation.status',
    confirmed_at: 'donation.confirmedAt',
    campaign_ref: 'donation.campaignRef',
    campaign_title: 'donation.campaignTitle',
    donor_address: 'donation.donorAddress',
};

const FUNDING_MILESTONES = [25, 50, 75, 100] as const;

type EmailMailer = typeof mailer;

export class DonationNotFoundError extends Error {
    public readonly code = 'DONATION_NOT_FOUND';
    constructor(message = 'Donation not found') {
        super(message);
        this.name = 'DonationNotFoundError';
    }
}

export class DonationVerificationError extends Error {
    public readonly code: string;
    constructor(code: string, message: string) {
        super(message);
        this.name = 'DonationVerificationError';
        this.code = code;
    }
}

export type VerifyDonationResult = {
    donation: DonationResponseDto;
    /** True when this call performed a status/field transition. */
    updated: boolean;
};

const normalizeHex = (value: string | null | undefined) =>
    value ? value.trim().toLowerCase() : null;

const amountsEqual = (a: string, b: string): boolean => {
    try {
        return new Decimal(a).eq(new Decimal(b));
    } catch {
        return a === b;
    }
};

export class DonationService {
    private readonly donationRepository: Repository<DonationEntity>;
    private readonly campaignRepository?: Repository<CampaignEntity>;
    private readonly txVerifier?: DonationTxVerifier;
    private readonly webhooks?: WebhookService;
    private readonly userRepository?: Repository<UserEntity>;
    private readonly emailMailer: EmailMailer;

    constructor(
        donationRepository: Repository<DonationEntity>,
        campaignRepository?: Repository<CampaignEntity>,
        txVerifier?: DonationTxVerifier,
        webhooks?: WebhookService,
        userRepository?: Repository<UserEntity>,
        emailMailer?: EmailMailer
    );
    constructor(
        donationRepository: Repository<DonationEntity>,
        userRepository?: Repository<UserEntity>,
        campaignRepository?: Repository<CampaignEntity>,
        emailMailer?: EmailMailer
    );
    constructor(
        donationRepository: Repository<DonationEntity>,
        second?:
            | Repository<CampaignEntity>
            | Repository<UserEntity>,
        third?: DonationTxVerifier | Repository<CampaignEntity>,
        fourth?: WebhookService | EmailMailer,
        fifth?: Repository<UserEntity>,
        sixth?: EmailMailer
    ) {
        this.donationRepository = donationRepository;
        const isEmailMailer = (value: unknown): value is EmailMailer =>
            typeof value === 'object' &&
            value !== null &&
            'sendDonationReceipt' in value;

        if (isEmailMailer(fourth)) {
            this.userRepository = second as
                | Repository<UserEntity>
                | undefined;
            this.campaignRepository = third as
                | Repository<CampaignEntity>
                | undefined;
            this.emailMailer = fourth;
            return;
        }

        this.campaignRepository = second as
            | Repository<CampaignEntity>
            | undefined;
        this.txVerifier = third as DonationTxVerifier | undefined;
        this.webhooks = fourth as WebhookService | undefined;
        this.userRepository = fifth;
        this.emailMailer = sixth ?? mailer;
    }

    async createDonation(
        dto: CreateDonationInput
    ): Promise<DonationResponseDto> {
        let donorAddress = dto.donorAddress.toLowerCase();
        let donorMuxedId: string | null = null;
        try {
            const normalizedDonor = normalizeStellarAddress(dto.donorAddress);
            donorAddress = normalizedDonor.accountId;
            donorMuxedId = normalizedDonor.muxedId ?? null;
        } catch {
            // Non-Stellar addresses keep their existing normalized form.
        }
        const data: Partial<DonationEntity> = {
            campaignId: dto.campaignId,
            campaignRef: dto.campaignRef ?? null,
            campaignTitle: dto.campaignTitle ?? null,
            donorId: dto.donorId ?? null,
            donorAddress,
            donorMuxedId,
            donorName: dto.donorName ?? null,
            tokenAddress: dto.tokenAddress.toLowerCase(),
            tokenSymbol: dto.tokenSymbol.toUpperCase(),
            tokenDecimals: dto.tokenDecimals,
            amount: dto.amount,
            usdAmount: dto.usdAmount ?? '0',
            gasFee: dto.gasFee ?? '0',
            transactionHash: dto.transactionHash ?? null,
            blockNumber: dto.blockNumber ?? null,
            blockTimestamp: dto.blockTimestamp
                ? new Date(dto.blockTimestamp)
                : null,
            network: dto.network ?? ('mainnet' as any),
            isAnonymous: dto.isAnonymous ?? false,
            message: dto.message ?? null,
            status: DonationStatus.PENDING,
        };

        const entity = this.donationRepository.create(data);
        const saved = await this.donationRepository.save(entity);
        const response = this.formatResponse(saved);
        await this.webhooks?.emit('donation.created', { ...response }, saved.donorId ?? undefined).catch(() => undefined);
        return response;
    }

    async confirmDonation(id: string): Promise<DonationResponseDto | null> {
        const donation = await this.donationRepository.findOne({
            where: { id },
        });
        if (!donation) return null;
        if (donation.status === DonationStatus.CONFIRMED) {
            return this.formatResponse(donation);
        }
        if (donation.status !== DonationStatus.PENDING) {
            throw new Error(
                `Cannot confirm a donation with status ${donation.status}`
            );
        }

        const transactionHash = donation.transactionHash;
        if (!transactionHash) {
            throw new Error(
                'Cannot confirm a donation without a transaction hash'
            );
        }
        if (!this.userRepository || !this.campaignRepository) {
            throw new Error('Donation notification repositories are unavailable');
        }

        const confirmedAt = new Date();
        const updateResult = await this.donationRepository.update(
            { id, status: DonationStatus.PENDING },
            { status: DonationStatus.CONFIRMED, confirmedAt }
        );
        if (!updateResult.affected) {
            const latestDonation = await this.donationRepository.findOne({
                where: { id },
            });
            if (latestDonation?.status === DonationStatus.CONFIRMED) {
                return this.formatResponse(latestDonation);
            }
            if (!latestDonation) return null;
            throw new Error(
                `Cannot confirm a donation with status ${latestDonation.status}`
            );
        }

        const confirmedDonation = await this.donationRepository.findOne({
            where: { id },
        });
        if (!confirmedDonation) {
            throw new Error('Donation disappeared while being confirmed');
        }

        await this.sendReceipt(confirmedDonation, transactionHash);
        await this.sendMilestoneAlerts(confirmedDonation);
        return this.formatResponse(confirmedDonation);
    }

    async updateDonationStatus(id: string, status: DonationStatus): Promise<DonationResponseDto | null> {
        const entity = await this.donationRepository.findOne({ where: { id } });
        if (!entity) return null;
        const previousStatus = entity.status;
        entity.status = status;
        if (status === DonationStatus.CONFIRMED && !entity.confirmedAt) entity.confirmedAt = new Date();
        const saved = await this.donationRepository.save(entity);
        const response = this.formatResponse(saved);
        if (status !== previousStatus) {
            await this.webhooks?.emit('donation.status_changed', { ...response, previousStatus }, saved.donorId ?? undefined).catch(() => undefined);
        }
        return response;
    }

    async verifyDonation(
        donationId: string,
        options?: { transactionHash?: string | null }
    ): Promise<VerifyDonationResult> {
        const donation = await this.donationRepository.findOne({
            where: { id: donationId },
        });
        if (!donation) {
            throw new DonationNotFoundError();
        }

        // Idempotent: already resolved donations are returned as-is.
        if (donation.status === DonationStatus.CONFIRMED) {
            return { donation: this.formatResponse(donation), updated: false };
        }
        if (donation.status === DonationStatus.FAILED) {
            return { donation: this.formatResponse(donation), updated: false };
        }

        if (!this.txVerifier) {
            throw new DonationVerificationError(
                'VERIFIER_NOT_CONFIGURED',
                'On-chain donation verifier is not configured'
            );
        }

        const transactionHash =
            normalizeHex(options?.transactionHash) ??
            normalizeHex(donation.transactionHash);
        if (!transactionHash) {
            throw new DonationVerificationError(
                'MISSING_TRANSACTION_HASH',
                'Donation does not have a transaction hash to verify'
            );
        }

        // Prevent double-claiming the same transaction hash across donation rows.
        const existingClaim = await this.donationRepository.findOne({
            where: { transactionHash },
        });
        if (existingClaim && existingClaim.id !== donation.id) {
            const reason = `Transaction hash already claimed by donation ${existingClaim.id}`;
            logWarn('Donation verification blocked: tx hash double-claim', {
                donationId: donation.id,
                transactionHash,
                claimedBy: existingClaim.id,
            });
            throw new DonationVerificationError(
                'TX_HASH_ALREADY_CLAIMED',
                reason
            );
        }

        // Persist the tx hash on the record before verification so the unique
        // constraint protects against concurrent claims.
        if (donation.transactionHash !== transactionHash) {
            donation.transactionHash = transactionHash;
            try {
                await this.donationRepository.save(donation);
            } catch (error: any) {
                // Unique constraint race: another row claimed the hash.
                if (error?.code === '23505') {
                    throw new DonationVerificationError(
                        'TX_HASH_ALREADY_CLAIMED',
                        'Transaction hash is already associated with another donation'
                    );
                }
                throw error;
            }
        }

        const verification = await this.txVerifier.verifyTransaction({
            transactionHash,
            network: donation.network,
        });

        if (verification.status === 'pending') {
            // Still pending on-chain; no state transition.
            return { donation: this.formatResponse(donation), updated: false };
        }

        if (verification.status === 'failed') {
            const reason =
                verification.failureReason ?? 'Transaction failed on-chain';
            this.markFailed(
                donation,
                reason,
                verification.blockNumber,
                verification.blockTimestamp
            );
            await this.donationRepository.save(donation);
            logWarn('Donation marked FAILED after on-chain verification', {
                donationId: donation.id,
                transactionHash,
                reason,
            });
            return { donation: this.formatResponse(donation), updated: true };
        }

        // Confirmed on-chain: validate recipient/token/amount match the donation record.
        const mismatch = await this.findMismatch(donation, verification);
        if (mismatch) {
            this.markFailed(
                donation,
                mismatch,
                verification.blockNumber,
                verification.blockTimestamp
            );
            await this.donationRepository.save(donation);
            logWarn('Donation marked FAILED due to verification mismatch', {
                donationId: donation.id,
                transactionHash,
                reason: mismatch,
            });
            return { donation: this.formatResponse(donation), updated: true };
        }

        // Safe to confirm.
        donation.status = DonationStatus.CONFIRMED;
        donation.confirmedAt = donation.confirmedAt ?? new Date();
        if (verification.blockNumber != null) {
            donation.blockNumber = String(verification.blockNumber);
        }
        if (verification.blockTimestamp != null) {
            donation.blockTimestamp = verification.blockTimestamp;
        }

        try {
            const saved = await this.donationRepository.save(donation);
            return { donation: this.formatResponse(saved), updated: true };
        } catch (error: any) {
            // If a concurrent verifier confirmed it already, treat as idempotent success.
            if (error?.code === '23505') {
                const fresh = await this.donationRepository.findOne({
                    where: { id: donation.id },
                });
                if (fresh) {
                    return {
                        donation: this.formatResponse(fresh),
                        updated: false,
                    };
                }
            }
            logError('Failed to persist confirmed donation verification', error, {
                donationId: donation.id,
                transactionHash,
            });
            throw error;
        }
    }

    private async findMismatch(
        donation: DonationEntity,
        verification: {
            recipientAddress?: string | null;
            tokenAddress?: string | null;
            amount?: string | null;
        }
    ): Promise<string | null> {
        const expectedToken = normalizeHex(donation.tokenAddress);
        const actualToken = normalizeHex(verification.tokenAddress);
        if (actualToken && expectedToken && actualToken !== expectedToken) {
            return `Token address mismatch: expected ${expectedToken}, got ${actualToken}`;
        }

        if (verification.amount != null) {
            if (!amountsEqual(verification.amount, donation.amount)) {
                return `Amount mismatch: expected ${donation.amount}, got ${verification.amount}`;
            }
        }

        const actualRecipient = normalizeHex(verification.recipientAddress);
        if (actualRecipient) {
            const expectedRecipient = await this.resolveExpectedRecipient(
                donation.campaignId
            );
            if (expectedRecipient && actualRecipient !== expectedRecipient) {
                return `Recipient/campaign address mismatch: expected ${expectedRecipient}, got ${actualRecipient}`;
            }
        }

        return null;
    }

    private async resolveExpectedRecipient(
        campaignId: string
    ): Promise<string | null> {
        // The campaign's on-chain identifier/address is stored as campaignId.
        // When a campaign repository is available, prefer the persisted campaignId
        // (confirms the campaign exists) and also allow matching by campaignId directly.
        if (this.campaignRepository) {
            const campaign = await this.campaignRepository.findOne({
                where: { campaignId },
            });
            if (campaign) {
                return normalizeHex(campaign.campaignId);
            }
        }
        // Fall back to comparing against the donation's campaignId value.
        return normalizeHex(campaignId);
    }

    private markFailed(
        donation: DonationEntity,
        _reason: string,
        blockNumber?: string | null,
        blockTimestamp?: Date | null
    ): void {
        donation.status = DonationStatus.FAILED;
        donation.confirmedAt = null;
        if (blockNumber != null) {
            donation.blockNumber = String(blockNumber);
        }
        if (blockTimestamp != null) {
            donation.blockTimestamp = blockTimestamp;
        }
        // Reason is logged by caller; no failureReason column on the entity.
    }

    async listDonations(
        query: ListDonationsQuery
    ): Promise<PaginatedResponse<DonationResponseDto>> {
        const qb = this.buildBaseQuery(query);

        const totalRows = await qb.getCount();
        const totalPages = Math.ceil(totalRows / query.limit);

        const sortColumn =
            SORT_FIELD_MAP[query.sort_by] ?? 'donation.createdAt';
        qb.orderBy(sortColumn, query.sort_order === 'asc' ? 'ASC' : 'DESC');
        qb.skip((query.page - 1) * query.limit).take(query.limit);

        const entities = await qb.getMany();
        const data = entities.map((e) => this.formatResponse(e, true));

        return {
            data,
            meta: {
                page: query.page,
                limit: query.limit,
                totalRows,
                totalPages,
            },
        };
    }

    async getDonationById(id: string): Promise<DonationResponseDto | null> {
        const entity = await this.donationRepository.findOne({ where: { id } });
        return entity ? this.formatResponse(entity) : null;
    }

    async canAccessDonation(
        id: string,
        userId: string,
        admin = false
    ): Promise<boolean> {
        if (admin) return true;

        const entity = await this.donationRepository.findOne({ where: { id } });
        if (!entity) return false;
        if (entity.donorId === userId) return true;

        if (!this.campaignRepository) return false;
        const campaign = await this.campaignRepository.findOne({
            where: { campaignId: entity.campaignId },
        });
        return campaign?.userId === userId;
    }

    async getDonationsByCampaign(
        campaignId: string,
        query: Omit<ListDonationsQuery, 'campaign_id'>
    ): Promise<PaginatedResponse<DonationResponseDto>> {
        const qb = this.buildBaseQuery({ ...query, campaign_id: campaignId });

        const totalRows = await qb.getCount();
        const totalPages = Math.ceil(totalRows / query.limit);

        const sortColumn =
            SORT_FIELD_MAP[query.sort_by] ?? 'donation.createdAt';
        qb.orderBy(sortColumn, query.sort_order === 'asc' ? 'ASC' : 'DESC');
        qb.skip((query.page - 1) * query.limit).take(query.limit);

        const entities = await qb.getMany();
        const data = entities.map((e) => this.formatResponse(e));

        return {
            data,
            meta: {
                page: query.page,
                limit: query.limit,
                totalRows,
                totalPages,
            },
        };
    }

    async getDonationsByDonor(
        donorId: string,
        query: Omit<ListDonationsQuery, 'donor_id'>
    ): Promise<PaginatedResponse<DonationResponseDto>> {
        const qb = this.buildBaseQuery({ ...query, donor_id: donorId });

        const totalRows = await qb.getCount();
        const totalPages = Math.ceil(totalRows / query.limit);

        const sortColumn =
            SORT_FIELD_MAP[query.sort_by] ?? 'donation.createdAt';
        qb.orderBy(sortColumn, query.sort_order === 'asc' ? 'ASC' : 'DESC');
        qb.skip((query.page - 1) * query.limit).take(query.limit);

        const entities = await qb.getMany();
        const data = entities.map((e) => this.formatResponse(e));

        return {
            data,
            meta: {
                page: query.page,
                limit: query.limit,
                totalRows,
                totalPages,
            },
        };
    }

    async getDonationStats(campaignId?: string): Promise<DonationStatsDto> {
        const qb = this.donationRepository
            .createQueryBuilder('donation')
            .select('COUNT(donation.id)', 'totalDonations')
            .addSelect(
                'COALESCE(SUM(CAST(donation.amount AS numeric)), 0)',
                'totalAmount'
            )
            .addSelect(
                'COALESCE(SUM(CAST(donation.usdAmount AS numeric)), 0)',
                'totalUsdAmount'
            )
            .addSelect('COUNT(DISTINCT donation.donorAddress)', 'uniqueDonors');

        if (campaignId) {
            qb.where('donation.campaignId = :campaignId', { campaignId });
        }

        const result = await qb.getRawOne<{
            totalDonations: string;
            totalAmount: string;
            totalUsdAmount: string;
            uniqueDonors: string;
        }>();

        const totalDonations = Number(result?.totalDonations ?? 0);
        const totalAmount = result?.totalAmount ?? '0';
        const totalUsdAmount = result?.totalUsdAmount ?? '0';

        const avgAmount =
            totalDonations > 0
                ? new Decimal(totalAmount).div(totalDonations).toString()
                : '0';
        const avgUsdAmount =
            totalDonations > 0
                ? new Decimal(totalUsdAmount).div(totalDonations).toString()
                : '0';

        return {
            totalAmount,
            totalUsdAmount,
            totalDonations,
            uniqueDonors: Number(result?.uniqueDonors ?? 0),
            averageAmount: avgAmount,
            averageUsdAmount: avgUsdAmount,
        };
    }

    async getCampaignProgress(campaignId: string): Promise<CampaignProgressDto> {
        // Get confirmed total raised using SQL SUM with decimal.js precision
        const statsQb = this.donationRepository
            .createQueryBuilder('donation')
            .select('COALESCE(SUM(CAST(donation.amount AS numeric)), 0)', 'totalRaised')
            .addSelect('COUNT(DISTINCT donation.donorAddress)', 'donorCount')
            .where('donation.campaignId = :campaignId', { campaignId })
            .andWhere('donation.status = :confirmedStatus', {
                confirmedStatus: DonationStatus.CONFIRMED,
            });

        const statsResult = await statsQb.getRawOne<{
            totalRaised: string;
            donorCount: string;
        }>();

        const totalRaised = statsResult?.totalRaised ?? '0';
        const donorCount = Number(statsResult?.donorCount ?? 0);

        // Get top non-anonymous contributors
        const contributorsQb = this.donationRepository
            .createQueryBuilder('donation')
            .select('donation.donorName', 'donorName')
            .addSelect('donation.donorAddress', 'donorAddress')
            .addSelect(
                'SUM(CAST(donation.amount AS numeric))',
                'totalDonated'
            )
            .where('donation.campaignId = :campaignId', { campaignId })
            .andWhere('donation.isAnonymous = :isAnonymous', {
                isAnonymous: false,
            })
            .andWhere('donation.status = :confirmedStatus', {
                confirmedStatus: DonationStatus.CONFIRMED,
            })
            .groupBy('donation.donorName')
            .addGroupBy('donation.donorAddress')
            .orderBy('totalDonated', 'DESC')
            .limit(5);

        const contributorsResult = await contributorsQb.getRawMany<{
            donorName: string | null;
            donorAddress: string | null;
            totalDonated: string;
        }>();

        const topContributors = contributorsResult.map((c) => ({
            donorName: c.donorName,
            donorAddress: c.donorAddress,
            amount: c.totalDonated,
        }));

        // Calculate progress percentage using decimal.js for precision
        const targetAmountQb = this.donationRepository
            .createQueryBuilder('campaign')
            .select('target_amount', 'targetAmount')
            .where('campaign_id = :campaignId', { campaignId });

        const targetResult = await targetAmountQb.getRawOne<{
            targetAmount: string;
        }>();

        const targetAmount = targetResult?.targetAmount ?? '0';
        const totalRaisedDecimal = new Decimal(totalRaised);
        const targetAmountDecimal = new Decimal(targetAmount);
        const progressPercent = targetAmountDecimal.gt(0)
            ? totalRaisedDecimal.div(targetAmountDecimal).mul(100).toString()
            : '0';

        return {
            totalRaised,
            donorCount,
            progressPercent,
            topContributors,
        };
    }

    private buildBaseQuery(
        query: Partial<ListDonationsQuery>
    ): SelectQueryBuilder<DonationEntity> {
        const qb = this.donationRepository.createQueryBuilder('donation');

        if (query.campaign_id) {
            qb.andWhere('donation.campaignId = :campaignId', {
                campaignId: query.campaign_id,
            });
        }

        if (query.donor_id) {
            qb.andWhere('donation.donorId = :donorId', {
                donorId: query.donor_id,
            });
        }

        if (query.donation_token) {
            qb.andWhere('donation.tokenAddress = :tokenAddress', {
                tokenAddress: query.donation_token.toLowerCase(),
            });
        }

        if (query.status) {
            qb.andWhere('donation.status = :status', { status: query.status });
        }

        if (query.confirmed === true) {
            qb.andWhere('donation.status = :confirmedStatus', {
                confirmedStatus: DonationStatus.CONFIRMED,
            });
        } else if (query.confirmed === false) {
            qb.andWhere('donation.status != :confirmedStatus', {
                confirmedStatus: DonationStatus.CONFIRMED,
            });
        }

        if (query.from_date) {
            qb.andWhere('donation.createdAt >= :fromDate', {
                fromDate: new Date(query.from_date),
            });
        }

        if (query.to_date) {
            qb.andWhere('donation.createdAt <= :toDate', {
                toDate: new Date(query.to_date),
            });
        }

        if (query.min_amount) {
            qb.andWhere('CAST(donation.amount AS numeric) >= :minAmount', {
                minAmount: query.min_amount,
            });
        }

        if (query.max_amount) {
            qb.andWhere('CAST(donation.amount AS numeric) <= :maxAmount', {
                maxAmount: query.max_amount,
            });
        }

        if (query.search) {
            let normalizedSearch = query.search;
            try { normalizedSearch = normalizeStellarAddress(query.search).accountId; } catch { /* retain ordinary text search */ }
            qb.andWhere(
                '(donation.donorAddress ILIKE :search OR donation.donorName ILIKE :search OR donation.campaignRef ILIKE :search OR donation.campaignTitle ILIKE :search)',
                { search: `%${normalizedSearch}%` }
            );
        }

        return qb;
    }

    private formatResponse(
        entity: DonationEntity,
        isAdmin = false
    ): DonationResponseDto {
        const showIdentity = !entity.isAnonymous || isAdmin;
        return {
            id: entity.id,
            campaignId: entity.campaignId,
            campaignRef: entity.campaignRef,
            campaignTitle: entity.campaignTitle,
            donorId: showIdentity ? entity.donorId : null,
            donorAddress: showIdentity ? entity.donorAddress : '',
            donorName: showIdentity ? entity.donorName : null,
            transactionHash: entity.transactionHash,
            blockNumber: entity.blockNumber,
            blockTimestamp: entity.blockTimestamp,
            gasFee: entity.gasFee,
            amount: entity.amount,
            usdAmount: entity.usdAmount,
            tokenAddress: entity.tokenAddress,
            tokenSymbol: entity.tokenSymbol,
            tokenDecimals: entity.tokenDecimals,
            status: entity.status,
            confirmedAt: entity.confirmedAt,
            isAnonymous: entity.isAnonymous,
            message: showIdentity ? entity.message : null,
            network: entity.network,
            createdAt: entity.createdAt,
            updatedAt: entity.updatedAt,
        };
    }

    private async sendReceipt(
        donation: DonationEntity,
        transactionHash: string
    ): Promise<void> {
        if (!donation.donorId) return;

        const donor = await this.userRepository?.findOne({
            where: { id: donation.donorId },
        });
        if (!donor) return;

        const receipt: DonationReceipt = {
            to: donor.email,
            campaignName:
                donation.campaignTitle ??
                donation.campaignRef ??
                donation.campaignId,
            amount: donation.amount,
            tokenSymbol: donation.tokenSymbol,
            transactionHash,
        };
        await this.emailMailer.sendDonationReceipt(receipt);
    }

    private async sendMilestoneAlerts(
        donation: DonationEntity
    ): Promise<void> {
        const campaign = await this.campaignRepository?.findOne({
            where: { campaignId: donation.campaignId },
        });
        if (!campaign || !campaign.targetAmount || !campaign.userId) return;
        if (campaign.donationToken.toLowerCase() !== donation.tokenAddress) {
            return;
        }

        const owner = await this.userRepository?.findOne({
            where: { id: campaign.userId },
        });
        if (!owner) return;

        const confirmedDonations = await this.donationRepository.find({
            where: {
                campaignId: donation.campaignId,
                status: DonationStatus.CONFIRMED,
                tokenAddress: donation.tokenAddress,
            },
        });
        const scale = new Decimal(10).pow(donation.tokenDecimals);
        const totalRaised = confirmedDonations.reduce(
            (total, item) => total.plus(new Decimal(item.amount).mul(scale)),
            new Decimal(0)
        );
        const previousRaised = totalRaised.minus(
            new Decimal(donation.amount).mul(scale)
        );
        const target = new Decimal(campaign.targetAmount);
        if (!target.isPositive()) return;

        for (const milestonePercent of FUNDING_MILESTONES) {
            const threshold = target.mul(milestonePercent).div(100);
            if (
                previousRaised.greaterThanOrEqualTo(threshold) ||
                totalRaised.lessThan(threshold)
            ) {
                continue;
            }

            const milestone: CampaignMilestone = {
                to: owner.email,
                campaignName:
                    campaign.title ?? campaign.campaignRef ?? campaign.campaignId,
                milestonePercent,
                raisedAmount: totalRaised.div(scale).toString(),
                targetAmount: target.div(scale).toString(),
                tokenSymbol: donation.tokenSymbol,
            };
            await this.emailMailer.sendCampaignMilestone(milestone);
        }
    }
}
