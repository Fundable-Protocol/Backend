import EnhancedRouter from '../../utils/enhancedRouter';
import policyMiddleware from '../../appMiddlewares/policy.middleware';
import {
    requireJwtAuthApi,
    requireSelfOrAdmin,
} from '../../appMiddlewares/jwtAuth.api';

import campaignRoutes from './campaign/campaign.routes';
import { checkDistributionRecipients } from './distribution/recipient-check.controller';
import { checkRecipientsSchema } from './distribution/recipient-check.validation';
import docsRoutes from './docs/docs.routes';
import donationRoutes from './Donation/donation.routes';
import networkRoutes from './network/network.routes';
import walletRoutes from './wallet/wallet.routes';
import apiKeyRoutes from './apiKey/apiKey.routes';
import tokenRoutes from './token/token.routes';
import webhookRoutes from './webhooks/webhook.routes';
import distributionRoutes from './distribution/distribution.routes';
import { exportDistributionCsv } from './distribution/distribution.export.controller';
import { updateDistributionParamsSchema } from './distribution/distribution.validation';
import platformRoutes from './platform/platform.routes';
import {
    listCampaignDonationsQuerySchema,
    listUserDonationsQuerySchema,
} from './Donation/donation.validation';
import {
    getCampaignDonations,
    getUserDonations,
    getMyDonations,
} from './Donation/donation.controller';

const router = new EnhancedRouter();

router.use('/docs', docsRoutes);
router.use('/campaigns', campaignRoutes);
router.use('/donations', donationRoutes);
router.use('/network', networkRoutes);
router.use('/wallets', walletRoutes);
router.use('/api-keys', apiKeyRoutes);
router.use('/webhooks', webhookRoutes);
router.get(
    '/distributions/:id/export.csv',
    requireJwtAuthApi,
    policyMiddleware(updateDistributionParamsSchema, 'params'),
    exportDistributionCsv()
);
router.use('/distributions', distributionRoutes);
router.use('/platform', platformRoutes);
router.use('/tokens', tokenRoutes);

router.post(
    '/distributions/recipients/check',
    requireJwtAuthApi,
    policyMiddleware(checkRecipientsSchema),
    checkDistributionRecipients
);

router.get(
    '/campaigns/:campaignId/donations',
    policyMiddleware(listCampaignDonationsQuerySchema, 'query'),
    getCampaignDonations
);
router.get(
    '/users/me/donations',
    requireJwtAuthApi,
    policyMiddleware(listUserDonationsQuerySchema, 'query'),
    getMyDonations
);
router.get(
    '/users/:userId/donations',
    requireJwtAuthApi,
    requireSelfOrAdmin,
    policyMiddleware(listUserDonationsQuerySchema, 'query'),
    getUserDonations
);

export default router.getRouter();