import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { explorerUrl } from './stellar';
import { Network } from '../types/enums';

describe('explorerUrl', () => {
    it('builds public transaction, account and contract URLs', () => {
        assert.equal(
            explorerUrl(Network.MAINNET, 'tx', 'abc123'),
            'https://stellar.expert/explorer/public/tx/abc123'
        );
        assert.equal(
            explorerUrl(Network.MAINNET, 'account', 'GABC'),
            'https://stellar.expert/explorer/public/account/GABC'
        );
        assert.equal(
            explorerUrl(Network.MAINNET, 'contract', 'CABC'),
            'https://stellar.expert/explorer/public/contract/CABC'
        );
    });
    it('builds testnet URLs', () => {
        assert.equal(
            explorerUrl(Network.TESTNET, 'tx', 'abc123'),
            'https://stellar.expert/explorer/testnet/tx/abc123'
        );
        assert.equal(
            explorerUrl(Network.TESTNET, 'account', 'GABC'),
            'https://stellar.expert/explorer/testnet/account/GABC'
        );
        assert.equal(
            explorerUrl(Network.TESTNET, 'contract', 'CABC'),
            'https://stellar.expert/explorer/testnet/contract/CABC'
        );
    });
    it('omits unsupported networks and empty identifiers', () => {
        assert.equal(explorerUrl(Network.POLYGON, 'tx', 'abc'), undefined);
        assert.equal(explorerUrl(Network.MAINNET, 'tx', ' '), undefined);
    });
});
