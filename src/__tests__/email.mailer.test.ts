import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';

import { createMailer } from '../services/email/mailer';

const smtpConfig = {
    SMTP_HOST: 'localhost',
    SMTP_PORT: 1025,
    SMTP_USER: 'test',
    SMTP_PASS: 'test',
    EMAIL_FROM: 'receipts@example.test',
};

test('renders donation receipt payload through Nodemailer JSON transport', async () => {
    const mailer = createMailer({
        config: smtpConfig,
        transporter: nodemailer.createTransport({ jsonTransport: true }),
    });

    const info = await mailer.sendDonationReceipt({
        to: 'donor@example.test',
        campaignName: 'Clean Water',
        amount: '12.5',
        tokenSymbol: 'USDC',
        transactionHash: '0x123abc',
    });

    assert.ok(info);
    const message = JSON.parse(info.message);
    assert.equal(message.to[0].address, 'donor@example.test');
    assert.equal(message.subject, 'Donation receipt for Clean Water');
    assert.match(message.text, /12\.5 USDC/);
    assert.match(message.text, /0x123abc/);
    assert.match(message.html, /Clean Water/);
    assert.match(message.html, /12\.5 USDC/);
    assert.match(message.html, /0x123abc/);
});

test('renders campaign funding milestone payload', async () => {
    const mailer = createMailer({
        config: smtpConfig,
        transporter: nodemailer.createTransport({ jsonTransport: true }),
    });

    const info = await mailer.sendCampaignMilestone({
        to: 'owner@example.test',
        campaignName: 'Community Garden',
        milestonePercent: 50,
        raisedAmount: '50',
        targetAmount: '100',
        tokenSymbol: 'DAI',
    });

    assert.ok(info);
    const message = JSON.parse(info.message);
    assert.equal(message.to[0].address, 'owner@example.test');
    assert.match(message.text, /50%/);
    assert.match(message.text, /50 DAI/);
    assert.match(message.text, /100 DAI/);
    assert.match(message.html, /Community Garden/);
});

test('uses a no-op transport and structured warning when SMTP is not configured', async () => {
    const warnings: Array<{ event: string; context: Record<string, unknown> }> =
        [];
    const mailer = createMailer({
        config: {},
        logger: {
            warn: (event, context) => warnings.push({ event, context }),
        },
    });

    const result = await mailer.sendDonationReceipt({
        to: 'donor@example.test',
        campaignName: 'Clean Water',
        amount: '12.5',
        tokenSymbol: 'USDC',
        transactionHash: '0x123abc',
    });

    assert.equal(result, undefined);
    assert.equal(warnings[0]?.event, 'email.smtp_unconfigured');
    assert.deepEqual(warnings[0]?.context.missing, [
        'SMTP_HOST',
        'SMTP_PORT',
        'SMTP_USER',
        'SMTP_PASS',
        'EMAIL_FROM',
    ]);
});
