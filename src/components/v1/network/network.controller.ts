import type { Request, Response } from 'express';

import {
    SorobanRpcUnavailableError,
    sorobanNetworkStatusService,
    type SorobanNetworkStatusService,
} from '../../../services/stellar/networkStatus.service';
import { sendError, sendSuccess } from '../../../utils/apiResponse';

export const createGetNetworkStatusHandler =
    (service: Pick<SorobanNetworkStatusService, 'getStatus'>) =>
    async (_req: Request, res: Response) => {
        try {
            const status = await service.getStatus();
            return sendSuccess(res, status, 200);
        } catch (error) {
            const reason =
                error instanceof SorobanRpcUnavailableError ||
                error instanceof Error
                    ? error.message
                    : 'Soroban RPC is unreachable';

            return sendError(res, 503, {
                code: 'SOROBAN_RPC_UNAVAILABLE',
                message: 'Soroban RPC is currently unreachable',
                details: { reason },
            });
        }
    };

export const getNetworkStatus = createGetNetworkStatusHandler(
    sorobanNetworkStatusService
);
