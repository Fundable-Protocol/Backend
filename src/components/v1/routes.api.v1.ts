import EnhancedRouter from '../../utils/enhancedRouter';
import policyMiddleware from '../../appMiddlewares/policy.middleware';
import {
    requireJwtAuthApi,
    requireSelfOrAdmin,
} from '../../appMiddlewares/jwtAuth.api';

import auditLogRoutes from './audit/auditLog.routes';
import authRoutes from './auth/auth.routes';
import campaignRoutes from './campaign/campaign.routes';
import docsRoutes from './docs/docs.routes';
import donationRoutes from './Donation/donation.routes';
import networkRoutes from './network/network.routes';
import walletRoutes from './wallet/wallet.routes';
import distributionRoutes from './distribution/distribution.routes';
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
router.use('/audit-logs', auditLogRoutes);
router.use('/auth', authRoutes);
router.use('/campaigns', campaignRoutes);
router.use('/donations', donationRoutes);
router.use('/network', networkRoutes);
router.use('/wallets', walletRoutes);
router.use('/distributions', distributionRoutes);
router.use('/platform', platformRoutes);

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