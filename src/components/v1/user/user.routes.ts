import { Router } from 'express';

import {
    requireAdminApi,
    requireJwtAuthApi,
} from '../../../appMiddlewares/jwtAuth.api';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import { getMyProfile, listUsers, updateMyProfile } from './user.controller';
import { listUsersQuerySchema, updateUserSchema } from './user.validation';

const router = Router();

router.get('/me', requireJwtAuthApi, getMyProfile);
router.patch(
    '/me',
    requireJwtAuthApi,
    policyMiddleware(updateUserSchema),
    updateMyProfile
);
router.get(
    '/',
    requireJwtAuthApi,
    requireAdminApi,
    policyMiddleware(listUsersQuerySchema, 'query'),
    listUsers
);

export default router;
