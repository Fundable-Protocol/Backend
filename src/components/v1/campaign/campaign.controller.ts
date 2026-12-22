import type { Response } from 'express';
import { ZodError } from 'zod';

import type { IRequest } from '../../../types/global';
import { sendError, sendSuccess } from '../../../utils/apiResponse';
import {
    campaignIdParamSchema,
    createCampaignSchema,
    listCampaignsQuerySchema,
    updateCampaignSchema,
} from './campaign.validation';
import { isAdminRequest } from '../../../appMiddlewares/jwtAuth.api';
import {
    CampaignForbiddenError,
    CampaignNotFoundError,
} from './campaign.service';
import AppDataSource from '../../../config/persistence/data-source';
import CampaignEntity from './campaign.entity';
import AuditLogEntity from '../audit/auditLog.entity';
import { CampaignService } from './campaign.service';
import { createCairoCampaignClient } from '../../../services/cairo/campaignFactory.client';
import logger from '../../../utils/logger';
import WalletEntity from '../wallet/wallet.entity';
import UserEntity from '../user/user.entity';
import { DonationService } from '../Donation/donation.service';
import { DonationEntity } from '../Donation/donation.entity';
import { Decimal } from 'decimal.js';

const mapCreateCampaignError = (error: unknown) => {
    const code =
        typeof (error as any)?.code === 'string'
            ? (error as any).code
            : 'INTERNAL_ERROR';

    switch (code) {
        case 'DUPLICATE_CAMPAIGN_REF':
            return {
                status: 409,
                code,
                message: 'campaign_ref already exists',
            };
        case 'INSUFFICIENT_BALANCE':
            return {
                status: 400,
                code,
                message: 'Insufficient wallet balance for transaction fees',
            };
        case 'WALLET_NOT_FOUND':
            return { status: 400, code, message: 'Wallet not found' };
        case 'MISSING_WALLET_ADDRESS':
            return {
                status: 400,
                code,
                message: 'Token does not include a wallet address claim',
            };
        default:
            return {
                status: 500,
                code,
                message:
                    error instanceof Error
                        ? error.message
                        : 'Internal server error',
            };
    }
};

export const createCampaign = async (req: IRequest, res: Response) => {
    if (!req.auth?.userId) {
        return sendError(res, 401, {
            code: 'AUTH_REQUIRED',
            message: 'Authentication required',
        });
    }

    try {
        const parsed = createCampaignSchema.parse(req.body);

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const service = new CampaignService(
            AppDataSource.getRepository(CampaignEntity),
            AppDataSource.getRepository(AuditLogEntity),
            AppDataSource.getRepository(WalletEntity),
            AppDataSource.getRepository(UserEntity),
            createCairoCampaignClient()
        );

        const saved = await service.createCampaign({
            userId: req.auth.userId,
            walletAddress: req.auth.walletAddress,
            campaignRef: parsed.campaign_ref,
            targetAmount: parsed.target_amount,
            donationToken: parsed.donation_token,
            title: parsed.title,
        });

        return sendSuccess(
            res,
            {
                campaign_id: saved.campaignId,
                campaign_ref: saved.campaignRef,
                title: saved.title,
                target_amount: saved.targetAmount,
                donation_token: saved.donationToken,
                transaction_hash: saved.transactionHash,
                created_at: saved.createdAt.toISOString(),
            },
            201
        );
    } catch (error) {
        if (error instanceof ZodError) {
            const issue = error.issues?.[0];
            return sendError(res, 400, {
                code: 'VALIDATION_ERROR',
                message: issue
                    ? `${issue.path.join('.')} ${issue.message}`
                    : 'Invalid request',
                details: { issues: error.issues },
            });
        }

        const mapped = mapCreateCampaignError(error);
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                code: mapped.code,
                message: mapped.message,
            })
        );
        return sendError(res, mapped.status, {
            code: mapped.code,
            message: mapped.message,
        });
    }
};

export const getCampaignSummary = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const { campaignId } = req.params;

        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const donationService = new DonationService(
            AppDataSource.getRepository(DonationEntity)
        );

        const progress = await donationService.getCampaignProgress(campaignId);

        return sendSuccess(res, progress);
    } catch (error) {
        logger.error(
            JSON.stringify({
                name: (error as any)?.name,
                message: (error as Error)?.message,
            })
        );
        return sendError(res, 500, {
            code: 'INTERNAL_ERROR',
            message: 'Failed to get campaign summary',
        });
    }
};

const serializeCampaign = (campaign: CampaignEntity) => ({
    campaign_id: campaign.campaignId,
    campaign_ref: campaign.campaignRef,
    user_id: campaign.userId,
    title: campaign.title,
    target_amount: campaign.targetAmount,
    donation_token: campaign.donationToken,
    transaction_hash: campaign.transactionHash,
    created_at: campaign.createdAt.toISOString(),
});

const buildReadService = () =>
    new CampaignService(
        AppDataSource.getRepository(CampaignEntity),
        AppDataSource.getRepository(AuditLogEntity),
        AppDataSource.getRepository(WalletEntity),
        AppDataSource.getRepository(UserEntity),
        createCairoCampaignClient(),
        AppDataSource.getRepository(DonationEntity)
    );

const sendValidationError = (res: Response, error: ZodError) => {
    const issue = error.issues[0];
    return sendError(res, 400, {
        code: 'VALIDATION_ERROR',
        message: issue
            ? `${issue.path.join('.')} ${issue.message}`.trim()
            : 'Invalid request',
        details: { issues: error.issues },
    });
};

const handleCampaignError = (res: Response, error: unknown, context: string) => {
    if (error instanceof CampaignNotFoundError) {
        return sendError(res, 404, {
            code: 'CAMPAIGN_NOT_FOUND',
            message: error.message,
        });
    }
    if (error instanceof CampaignForbiddenError) {
        return sendError(res, 403, { code: 'FORBIDDEN', message: error.message });
    }

    logger.error(
        JSON.stringify({
            context,
            name: (error as any)?.name,
            message: (error as Error)?.message,
        })
    );
    return sendError(res, 500, {
        code: 'INTERNAL_ERROR',
        message: 'Internal server error',
    });
};

export const listCampaigns = async (req: IRequest, res: Response) => {
    const query = listCampaignsQuerySchema.safeParse(req.query);
    if (!query.success) return sendValidationError(res, query.error);

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const result = await buildReadService().listCampaigns(query.data);

        return sendSuccess(res, {
            data: result.items.map(serializeCampaign),
            meta: {
                page: result.page,
                limit: result.limit,
                totalRows: result.total,
                totalPages: result.totalPages,
            },
        });
    } catch (error) {
        return handleCampaignError(res, error, 'listCampaigns');
    }
};

export const getCampaign = async (req: IRequest, res: Response) => {
    const params = campaignIdParamSchema.safeParse(req.params);
    if (!params.success) return sendValidationError(res, params.error);

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const { campaign, totalRaised, donorCount } =
            await buildReadService().getCampaign(params.data.campaignId);

        return sendSuccess(res, {
            ...serializeCampaign(campaign),
            totalRaised,
            donorCount,
        });
    } catch (error) {
        return handleCampaignError(res, error, 'getCampaign');
    }
};

export const updateCampaign = async (req: IRequest, res: Response) => {
    if (!req.auth?.userId) {
        return sendError(res, 401, {
            code: 'AUTH_REQUIRED',
            message: 'Authentication required',
        });
    }

    const params = campaignIdParamSchema.safeParse(req.params);
    if (!params.success) return sendValidationError(res, params.error);
    const body = updateCampaignSchema.safeParse(req.body);
    if (!body.success) return sendValidationError(res, body.error);

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const updated = await buildReadService().updateCampaign({
            campaignId: params.data.campaignId,
            actorId: req.auth.userId,
            actorIsAdmin: isAdminRequest(req),
            title: body.data.title,
        });

        return sendSuccess(res, serializeCampaign(updated));
    } catch (error) {
        return handleCampaignError(res, error, 'updateCampaign');
    }
};
