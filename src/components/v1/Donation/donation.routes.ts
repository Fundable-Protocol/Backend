import EnhancedRouter from '../../../utils/enhancedRouter';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import { idempotencyMiddleware } from '../../../appMiddlewares/idempotency.middleware';
import {
    requireJwtAuthApi,
    requireAdminApi,
    requireSelfOrAdmin,
} from '../../../appMiddlewares/jwtAuth.api';
import { donationWriteRateLimiter } from '../../../appMiddlewares/security.middleware';
import {
    createDonationSchema,
    listDonationsQuerySchema,
    listCampaignDonationsQuerySchema,
    listUserDonationsQuerySchema,
    donationParamsSchema,
    verifyDonationSchema,
} from './donation.validation';
import {
    createDonation,
    listDonations,
    getDonationById,
    getCampaignDonations,
    getUserDonations,
    getMyDonations,
    getDonationStats,
    confirmDonation,
    verifyDonation,
} from './donation.controller';

const router = new EnhancedRouter();

router.post(
    '/',
    requireJwtAuthApi,
    donationWriteRateLimiter,
    policyMiddleware(createDonationSchema),
    idempotencyMiddleware,
    createDonation
);

router.get('/stats', requireJwtAuthApi, requireAdminApi, getDonationStats);
router.patch(
    '/:id/confirm',
    requireJwtAuthApi,
    requireAdminApi,
    policyMiddleware(donationParamsSchema, 'params'),
    confirmDonation
);
router.get(
    '/campaigns/:campaignId',
    policyMiddleware(listCampaignDonationsQuerySchema, 'query'),
    getCampaignDonations
);
router.get(
    '/users/me',
    requireJwtAuthApi,
    policyMiddleware(listUserDonationsQuerySchema, 'query'),
    getMyDonations
);
router.get(
    '/users/:userId',
    requireJwtAuthApi,
    requireSelfOrAdmin,
    policyMiddleware(listUserDonationsQuerySchema, 'query'),
    getUserDonations
);
router.get(
    '/',
    requireJwtAuthApi,
    requireAdminApi,
    policyMiddleware(listDonationsQuerySchema, 'query'),
    listDonations
);
router.post(
    '/:id/verify',
    requireJwtAuthApi,
    policyMiddleware(donationParamsSchema, 'params'),
    policyMiddleware(verifyDonationSchema),
    verifyDonation
);
router.get(
    '/:id',
    requireJwtAuthApi,
    policyMiddleware(donationParamsSchema, 'params'),
    getDonationById
);

export default router.getRouter();
