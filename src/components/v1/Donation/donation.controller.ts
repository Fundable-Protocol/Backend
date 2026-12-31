import type { Request, Response } from 'express';
import type { IRequest } from '../../../types/global';
import { sendSuccess, sendError } from '../../../utils/apiResponse';
import AppDataSource from '../../../config/persistence/data-source';
import DonationEntity from './donation.entity';
import CampaignEntity from '../campaign/campaign.entity';
import UserEntity from '../user/user.entity';
import { isAdminApi } from '../../../appMiddlewares/jwtAuth.api';
import { mailer } from '../../../services/email/mailer';
import {
    DonationService,
    DonationNotFoundError,
    DonationVerificationError,
} from './donation.service';
import { createDonationVerifierFromEnv } from './donation.verifier.starknet';
import type {
    CreateDonationInput,
    ListDonationsQuery,
} from './donation.validation';

const getService = () => {
    if (!AppDataSource.isInitialized) {
        throw new Error('Database not initialized');
    }
    const verifier = createDonationVerifierFromEnv();
    return new DonationService(
        AppDataSource.getRepository(DonationEntity),
        AppDataSource.getRepository(CampaignEntity),
        verifier ?? undefined,
        undefined,
        AppDataSource.getRepository(UserEntity),
        mailer
    );
};

const isDatabaseNotInitializedError = (error: unknown) =>
    error instanceof Error && /database not initialized/i.test(error.message);

const handleError = (
    res: Response,
    error: unknown,
    defaultMessage = 'Internal server error'
) => {
    if (isDatabaseNotInitializedError(error)) {
        return sendError(res, 500, {
            code: 'DB_NOT_READY',
            message: 'Database not initialized',
        });
    }

    const message = error instanceof Error ? error.message : defaultMessage;
    return sendError(res, 500, { code: 'INTERNAL_ERROR', message });
};

export const createDonation = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const body = req.body as CreateDonationInput;
        const donation = await service.createDonation({
            ...body,
            donorId: req.auth?.userId ?? body.donorId,
        });
        sendSuccess(res, donation, 201);
    } catch (error) {
        handleError(res, error, 'Failed to create donation');
    }
};

export const confirmDonation = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const id = req.params.id ?? '';
        const donation = await service.confirmDonation(id);
        if (!donation) {
            sendError(res, 404, {
                code: 'NOT_FOUND',
                message: 'Donation not found',
            });
            return;
        }
        sendSuccess(res, donation);
    } catch (error) {
        handleError(res, error, 'Failed to confirm donation');
    }
};

export const verifyDonation = async (
    req: Request,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const { id } = req.params as { id: string };
        const body = (req.body ?? {}) as { transactionHash?: string | null };

        const result = await service.verifyDonation(id, {
            transactionHash: body.transactionHash ?? undefined,
        });

        // 200 for idempotent/already-resolved; 200 also for updated (keeps API simple).
        sendSuccess(res, {
            ...result.donation,
            verification: { updated: result.updated },
        });
    } catch (error) {
        if (error instanceof DonationNotFoundError) {
            sendError(res, 404, {
                code: 'NOT_FOUND',
                message: 'Donation not found',
            });
            return;
        }
        if (error instanceof DonationVerificationError) {
            const status =
                error.code === 'TX_HASH_ALREADY_CLAIMED'
                    ? 409
                    : error.code === 'MISSING_TRANSACTION_HASH' ||
                        error.code === 'VERIFIER_NOT_CONFIGURED'
                      ? 400
                      : 400;
            sendError(res, status, { code: error.code, message: error.message });
            return;
        }
        handleError(res, error, 'Failed to verify donation');
    }
};

export const listDonations = async (
    req: Request,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const query = req.query as unknown as ListDonationsQuery;
        const result = await service.listDonations(query);
        sendSuccess(res, result);
    } catch (error) {
        handleError(res, error, 'Failed to list donations');
    }
};

export const getDonationById = async (
    req: Request,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const id = req.params.id ?? '';
        const donation = await service.getDonationById(id);

        if (!donation) {
            sendError(res, 404, {
                code: 'NOT_FOUND',
                message: 'Donation not found',
            });
            return;
        }

        const userId = (req as IRequest).auth?.userId;
        const canAccess = userId
            ? await service.canAccessDonation(id, userId, isAdminApi(req as IRequest))
            : false;
        if (!canAccess) {
            sendError(res, 403, {
                code: 'FORBIDDEN',
                message: 'You are not authorized to access this donation',
            });
            return;
        }

        sendSuccess(res, donation);
    } catch (error) {
        handleError(res, error, 'Failed to get donation');
    }
};

export const getCampaignDonations = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const campaignId = req.params.campaignId ?? '';
        const query = req.query as unknown as ListDonationsQuery;
        const result = await service.getDonationsByCampaign(campaignId, query);
        sendSuccess(res, result);
    } catch (error) {
        handleError(res, error, 'Failed to get campaign donations');
    }
};

export const getUserDonations = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const userId = req.params.userId ?? '';
        const query = req.query as unknown as ListDonationsQuery;
        const result = await service.getDonationsByDonor(userId, query);
        sendSuccess(res, result);
    } catch (error) {
        handleError(res, error, 'Failed to get user donations');
    }
};

export const getMyDonations = async (
    req: IRequest,
    res: Response
): Promise<void> => {
    try {
        if (!req.auth?.userId) {
            sendError(res, 401, {
                code: 'AUTH_REQUIRED',
                message: 'Authentication required',
            });
            return;
        }

        const service = getService();
        const query = req.query as unknown as ListDonationsQuery;
        const result = await service.getDonationsByDonor(
            req.auth.userId,
            query
        );
        sendSuccess(res, result);
    } catch (error) {
        handleError(res, error, 'Failed to get your donations');
    }
};

export const getDonationStats = async (
    req: Request,
    res: Response
): Promise<void> => {
    try {
        const service = getService();
        const campaignId = req.query.campaign_id as string | undefined;
        const stats = await service.getDonationStats(campaignId);
        sendSuccess(res, stats);
    } catch (error) {
        handleError(res, error, 'Failed to get donation stats');
    }
};
