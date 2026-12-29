import type { RequestHandler } from 'express';

import { sendSuccess } from '../../../utils/apiResponse';
import AppDataSource from '../../../config/persistence/data-source';
import AuthTokenEntity from './auth-token.entity';
import { createAuthTokenConsumer } from './auth.persistence';
import { AuthService } from './auth.service';
import { createAuthEmailSender } from './auth.mailer';
import UserEntity from '../user/user.entity';

const authService = new AuthService({
    users: AppDataSource.getRepository(UserEntity),
    tokens: AppDataSource.getRepository(AuthTokenEntity),
    sendEmail: createAuthEmailSender(),
    consumeToken: createAuthTokenConsumer(AppDataSource),
    frontendUrl: process.env.FRONTEND_URL ?? '',
});

const responseMessage =
    'If the account is eligible, an email will be sent with further instructions.';

export const requestPasswordReset: RequestHandler = async (req, res) => {
    await authService.requestPasswordReset(req.body.email);
    return sendSuccess(res, { message: responseMessage }, 202);
};

export const resetPassword: RequestHandler = async (req, res) => {
    await authService.resetPassword(req.body.token, req.body.password);
    return sendSuccess(res, { message: 'Password has been reset.' });
};

export const requestEmailVerification: RequestHandler = async (req, res) => {
    await authService.requestEmailVerification(req.body.email);
    return sendSuccess(res, { message: responseMessage }, 202);
};

export const verifyEmail: RequestHandler = async (req, res) => {
    await authService.verifyEmail(req.body.token);
    return sendSuccess(res, { message: 'Email address has been verified.' });
};
