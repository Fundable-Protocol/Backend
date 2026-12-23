import type { Response } from 'express';

import AppDataSource from '../../../config/persistence/data-source';
import { sendError, sendSuccess } from '../../../utils/apiResponse';
import type { IRequest } from '../../../types/global';
import { logInfo } from '../../../utils/logger';
import AuditLogEntity from '../audit/auditLog.entity';
import WalletEntity from './wallet.entity';
import walletRepository from './wallet.services';
import {
    isValidStarknetAddress,
    linkWalletSchema,
    normalizeWalletAddress,
    unlinkWalletParamsSchema,
} from './wallet.validations';

const isUniqueConstraintError = (error: unknown): boolean => {
    const code = (error as { code?: string })?.code;
    return code === '23505';
};

export const listWallets = async (_req: IRequest, res: Response) => {
    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const wallets = await walletRepository.find();
        return sendSuccess(res, wallets);
    } catch (error) {
        const err = error as Error;
        return sendError(res, 500, {
            code: 'WALLET_LIST_FAILED',
            message: 'Failed to retrieve wallets',
            details: { reason: err.message },
        });
    }
};

export const listMyWallets = async (req: IRequest, res: Response) => {
    const userId = req.auth?.userId;
    if (!userId) {
        return sendError(res, 401, {
            code: 'AUTH_REQUIRED',
            message: 'Authentication required',
        });
    }

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const repo = AppDataSource.getRepository(WalletEntity);
        const wallets = await repo.find({
            where: { userId },
            order: { createdAt: 'DESC' },
        });
        return sendSuccess(res, wallets);
    } catch (error) {
        const err = error as Error;
        return sendError(res, 500, {
            code: 'WALLET_LIST_FAILED',
            message: 'Failed to retrieve user wallets',
            details: { reason: err.message },
        });
    }
};

export const linkWallet = async (req: IRequest, res: Response) => {
    const userId = req.auth?.userId;
    if (!userId) {
        return sendError(res, 401, {
            code: 'AUTH_REQUIRED',
            message: 'Authentication required',
        });
    }

    const parsed = linkWalletSchema.safeParse(req.body);
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const message = issue
            ? `${issue.path.join('.')} ${issue.message}`.trim()
            : 'Invalid wallet payload';
        return sendError(res, 400, {
            code: 'VALIDATION_ERROR',
            message,
            details: { issues: parsed.error.issues },
        });
    }

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const { address, network, chainId, chainName } = parsed.data;
        const normalizedAddress = normalizeWalletAddress(address);
        const repo = AppDataSource.getRepository(WalletEntity);

        const existing = await repo.findOne({
            where: { address: normalizedAddress },
        });
        if (existing) {
            return sendError(res, 409, {
                code: 'WALLET_ALREADY_LINKED',
                message: 'Wallet address is already linked to an account',
            });
        }

        const defaultChainName = isValidStarknetAddress(normalizedAddress)
            ? 'starknet'
            : 'stellar';

        const wallet = repo.create({
            userId,
            address: normalizedAddress,
            network,
            chainId: chainId ?? `${defaultChainName}-${network}`,
            chainName: chainName ?? defaultChainName,
            balance: '0',
        });

        const saved = await repo.save(wallet);

        logInfo('Wallet linked', {
            userId,
            walletId: saved.id,
            address: saved.address,
            network: saved.network,
        });

        return sendSuccess(res, saved, 201);
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            return sendError(res, 409, {
                code: 'WALLET_ALREADY_LINKED',
                message: 'Wallet address is already linked to an account',
            });
        }

        const err = error as Error;
        return sendError(res, 500, {
            code: 'WALLET_LINK_FAILED',
            message: 'Failed to link wallet',
            details: { reason: err.message },
        });
    }
};

export const unlinkWallet = async (req: IRequest, res: Response) => {
    const userId = req.auth?.userId;
    if (!userId) {
        return sendError(res, 401, {
            code: 'AUTH_REQUIRED',
            message: 'Authentication required',
        });
    }

    const parsedParams = unlinkWalletParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
        return sendError(res, 400, {
            code: 'VALIDATION_ERROR',
            message: 'wallet id is required',
            details: { issues: parsedParams.error.issues },
        });
    }

    try {
        if (!AppDataSource.isInitialized) {
            return sendError(res, 500, {
                code: 'DB_NOT_READY',
                message: 'Database not initialized',
            });
        }

        const { id } = parsedParams.data;
        const walletRepo = AppDataSource.getRepository(WalletEntity);
        const wallet = await walletRepo.findOne({ where: { id } });

        if (!wallet) {
            return sendError(res, 404, {
                code: 'WALLET_NOT_FOUND',
                message: 'Wallet not found',
            });
        }

        if (wallet.userId !== userId) {
            return sendError(res, 403, {
                code: 'FORBIDDEN',
                message: 'You do not have permission to unlink this wallet',
            });
        }

        await walletRepo.remove(wallet);

        const auditRepo = AppDataSource.getRepository(AuditLogEntity);
        const auditEntry = auditRepo.create({
            userId,
            action: 'WALLET_UNLINKED',
            entity: 'wallet',
            entityId: wallet.id,
            details: {
                address: wallet.address,
                network: wallet.network,
            },
        });
        await auditRepo.save(auditEntry);

        logInfo('Wallet unlinked', {
            userId,
            walletId: wallet.id,
            address: wallet.address,
            network: wallet.network,
        });

        return sendSuccess(res, {
            id: wallet.id,
            address: wallet.address,
            unlinked: true,
        });
    } catch (error) {
        const err = error as Error;
        return sendError(res, 500, {
            code: 'WALLET_UNLINK_FAILED',
            message: 'Failed to unlink wallet',
            details: { reason: err.message },
        });
    }
};
