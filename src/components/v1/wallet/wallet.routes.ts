import { Router } from 'express';

import {
    requireAdminApi,
    requireJwtAuthApi,
} from '../../../appMiddlewares/jwtAuth.api';
import {
    linkWallet,
    listMyWallets,
    listWallets,
    unlinkWallet,
} from './wallet.controller';

const router = Router();

// List all wallets (JWT + admin required)
router.get('/', requireJwtAuthApi, requireAdminApi, listWallets);

// List authenticated user's own wallets
router.get('/me', requireJwtAuthApi, listMyWallets);

// Link a new StarkNet or Stellar wallet with ownership signature proof
router.post('/link', requireJwtAuthApi, linkWallet);

// Unlink an owned wallet
router.delete('/:id', requireJwtAuthApi, unlinkWallet);

export default router;
