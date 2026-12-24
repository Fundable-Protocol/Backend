import EnhancedRouter from '../../../utils/enhancedRouter';
import policyMiddleware from '../../../appMiddlewares/policy.middleware';
import { requireJwtAuthApi, requireAdminApi } from '../../../appMiddlewares/jwtAuth.api';

import {
    addPermissionSchema,
    addRoleSchema,
    deletePermissionSchema,
    deleteRoleSchema,
    editRoleSchema,
    editdRoleSchema,
} from './platform.validations';

import {
    addRole,
    getRoles,
    deleteRole,
    getPermissions,
    addPermissions,
    deletePermission,
    editRole,
} from './platformControllers/permission.controller';

const platformRouter = new EnhancedRouter();

const adminAuth = [requireJwtAuthApi, requireAdminApi];

platformRouter.post(
    '/roles',
    policyMiddleware(addRoleSchema),
    ...adminAuth,
    addRole,
);

platformRouter.get('/roles', ...adminAuth, getRoles);

platformRouter.patch(
    '/roles',
    policyMiddleware(editRoleSchema ?? editdRoleSchema),
    ...adminAuth,
    editRole,
);

platformRouter.delete(
    '/roles/:roleId',
    policyMiddleware(deleteRoleSchema, 'params'),
    ...adminAuth,
    deleteRole,
);

platformRouter.get('/permissions', ...adminAuth, getPermissions);

platformRouter.post(
    '/permissions',
    policyMiddleware(addPermissionSchema),
    ...adminAuth,
    addPermissions,
);

platformRouter.delete(
    '/permissions/:permissionId',
    policyMiddleware(deletePermissionSchema, 'params'),
    ...adminAuth,
    deletePermission,
);

export default platformRouter.getRouter();