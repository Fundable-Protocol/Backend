import nodemailer from 'nodemailer';

import type { AuthEmail, AuthEmailSender } from './auth.service';

export const createAuthEmailSender = (
    environment: NodeJS.ProcessEnv = process.env
): AuthEmailSender => {
    return async (email: AuthEmail) => {
        const {
            FRONTEND_URL,
            SMTP_HOST,
            SMTP_PORT,
            SMTP_USER,
            SMTP_PASSWORD,
            EMAIL_FROM,
        } = environment;

        const port = Number(SMTP_PORT);
        if (
            !FRONTEND_URL ||
            !SMTP_HOST ||
            !Number.isInteger(port) ||
            port <= 0 ||
            !SMTP_USER ||
            !SMTP_PASSWORD ||
            !EMAIL_FROM
        ) {
            throw new Error('Authentication email configuration is incomplete');
        }

        const frontendUrl = new URL(FRONTEND_URL);
        if (
            !['http:', 'https:'].includes(frontendUrl.protocol) ||
            (frontendUrl.protocol === 'http:' &&
                frontendUrl.hostname !== 'localhost')
        ) {
            throw new Error('FRONTEND_URL must use HTTPS outside localhost');
        }

        const transporter = nodemailer.createTransport({
            host: SMTP_HOST,
            port,
            secure: port === 465,
            auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
        });

        await transporter.sendMail({
            from: EMAIL_FROM,
            to: email.to,
            subject: email.subject,
            text: email.text,
        });
    };
};
