import type { Response } from 'express';

import type { IRequest } from '../../../types/global';
import { sendError, sendSuccess } from '../../../utils/apiResponse';
import userService from './user.services';
import type { ListUsersQuery, UpdateUserInput } from './user.validation';

const handleUserError = (res: Response, error: unknown) => {
    const code = (error as { code?: string })?.code;

    if (code === 'USER_NOT_FOUND') {
        return sendError(res, 404, { code, message: 'User not found' });
    }
    if (code === 'USERNAME_TAKEN') {
        return sendError(res, 409, { code, message: 'Username is already taken' });
    }

    return sendError(res, 500, {
        code: 'USER_OPERATION_FAILED',
        message: error instanceof Error ? error.message : 'User operation failed',
    });
};

export const getMyProfile = async (req: IRequest, res: Response) => {
    try {
        const profile = await userService.getProfile(
            req.auth!.userId,
            req.auth!.walletAddress
        );
        return sendSuccess(res, profile);
    } catch (error) {
        return handleUserError(res, error);
    }
};

export const updateMyProfile = async (req: IRequest, res: Response) => {
    try {
        const user = await userService.updateProfile(
            req.auth!.userId,
            req.body as UpdateUserInput
        );
        return sendSuccess(res, user);
    } catch (error) {
        return handleUserError(res, error);
    }
};

export const listUsers = async (req: IRequest, res: Response) => {
    try {
        const result = await userService.listUsers(req.query as unknown as ListUsersQuery);
        return sendSuccess(res, result);
    } catch (error) {
        return handleUserError(res, error);
    }
};
