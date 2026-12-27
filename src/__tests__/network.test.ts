import test from 'node:test';
import assert from 'node:assert/strict';
import { Network } from '../types/enums';
import { isStellarNetwork } from '../utils/network';

test('stellar network values exist and existing values unchanged', () => {
  assert.equal(Network.STELLAR_MAINNET, 'stellar_mainnet');
  assert.equal(Network.STELLAR_TESTNET, 'stellar_testnet');
  assert.equal(Network.MAINNET, 'mainnet');
  assert.equal(Network.POLYGON, 'polygon');
});

test('isStellarNetwork only matches stellar networks', () => {
  assert.equal(isStellarNetwork(Network.STELLAR_MAINNET), true);
  assert.equal(isStellarNetwork(Network.STELLAR_TESTNET), true);
  assert.equal(isStellarNetwork('stellar_testnet'), true);
  assert.equal(isStellarNetwork(Network.MAINNET), false);
  assert.equal(isStellarNetwork(Network.TESTNET), false);
  assert.equal(isStellarNetwork('polygon'), false);
  assert.equal(isStellarNetwork(null), false);
  assert.equal(isStellarNetwork(undefined), false);
});
