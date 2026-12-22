import { Router } from 'express';

import {
    requireAdminApi,
    requireJwtAuthApi,
} from '../../../appMiddlewares/jwtAuth.api';
import { listAuditLogs } from './auditLog.controller';

const router = Router();

// Audit logs expose who did what; admins only.
router.get('/', requireJwtAuthApi, requireAdminApi, listAuditLogs);

export default router;
