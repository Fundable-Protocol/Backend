import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export type DonationReceipt = {
    to: string;
    campaignName: string;
    amount: string;
    tokenSymbol: string;
    transactionHash: string;
};

export type CampaignMilestone = {
    to: string;
    campaignName: string;
    milestonePercent: number;
    raisedAmount: string;
    targetAmount: string;
    tokenSymbol: string;
};

type MailerConfig = {
    SMTP_HOST?: string;
    SMTP_PORT?: number;
    SMTP_USER?: string;
    SMTP_PASS?: string;
    EMAIL_FROM?: string;
};

type MailerLogger = {
    warn: (event: string, context: Record<string, unknown>) => void;
};

type MailerOptions = {
    config?: MailerConfig;
    transporter?: Transporter;
    logger?: MailerLogger;
};

const defaultLogger: MailerLogger = {
    warn: (event, context) => {
        process.stderr.write(
            `${JSON.stringify({ level: 'warn', event, ...context })}\n`
        );
    },
};

const escapeHtml = (value: string): string =>
    value.replace(/[&<>"']/g, (character) => {
        const entities: Record<string, string> = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        };
        return entities[character] ?? character;
    });

const readEnvironmentConfig = (): MailerConfig => ({
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT
        ? Number(process.env.SMTP_PORT)
        : undefined,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    EMAIL_FROM: process.env.EMAIL_FROM,
});

export const createMailer = ({
    config = readEnvironmentConfig(),
    transporter,
    logger = defaultLogger,
}: MailerOptions = {}) => {
    const missingConfig = (
        ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM'] as const
    ).filter((key) => !config[key]);

    const mailTransport =
        transporter ??
        (missingConfig.length
            ? undefined
            : nodemailer.createTransport({
                  host: config.SMTP_HOST,
                  port: config.SMTP_PORT,
                  secure: config.SMTP_PORT === 465,
                  auth: {
                      user: config.SMTP_USER,
                      pass: config.SMTP_PASS,
                  },
              }));

    if (!mailTransport) {
        logger.warn('email.smtp_unconfigured', {
            missing: missingConfig,
            transport: 'noop',
        });
    }

    const send = async (message: {
        to: string;
        subject: string;
        text: string;
        html: string;
    }) => {
        if (!mailTransport) return undefined;
        return mailTransport.sendMail({
            from: config.EMAIL_FROM,
            ...message,
        });
    };

    return {
        sendDonationReceipt: (receipt: DonationReceipt) => {
            const campaign = escapeHtml(receipt.campaignName);
            const amount = escapeHtml(receipt.amount);
            const symbol = escapeHtml(receipt.tokenSymbol);
            const transactionHash = escapeHtml(receipt.transactionHash);

            return send({
                to: receipt.to,
                subject: `Donation receipt for ${receipt.campaignName}`,
                text: [
                    `Thank you for supporting ${receipt.campaignName}.`,
                    `Donation: ${receipt.amount} ${receipt.tokenSymbol}`,
                    `Transaction: ${receipt.transactionHash}`,
                ].join('\n'),
                html: `<p>Thank you for supporting <strong>${campaign}</strong>.</p><p>Donation: <strong>${amount} ${symbol}</strong></p><p>Transaction: <code>${transactionHash}</code></p>`,
            });
        },
        sendCampaignMilestone: (milestone: CampaignMilestone) => {
            const campaign = escapeHtml(milestone.campaignName);
            const raisedAmount = escapeHtml(milestone.raisedAmount);
            const targetAmount = escapeHtml(milestone.targetAmount);
            const symbol = escapeHtml(milestone.tokenSymbol);

            return send({
                to: milestone.to,
                subject: `${milestone.campaignName} reached ${milestone.milestonePercent}% funding`,
                text: [
                    `${milestone.campaignName} has reached ${milestone.milestonePercent}% of its funding target.`,
                    `Raised: ${milestone.raisedAmount} ${milestone.tokenSymbol}`,
                    `Target: ${milestone.targetAmount} ${milestone.tokenSymbol}`,
                ].join('\n'),
                html: `<p><strong>${campaign}</strong> has reached <strong>${milestone.milestonePercent}%</strong> of its funding target.</p><p>Raised: ${raisedAmount} ${symbol} of ${targetAmount} ${symbol}</p>`,
            });
        },
    };
};

export const mailer = createMailer();
