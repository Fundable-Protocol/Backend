import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTokenRegistry, getTokensForNetwork, isTokenNetwork } from '../config/tokens';
import { createListTokensHandler } from '../components/v1/token/token.controller';

test('registry returns only requested network tokens', () => {
  const testnet = getTokensForNetwork('stellar_testnet');
  assert.deepEqual(testnet.map((t) => t.symbol), ['XLM', 'USDC']);
  assert.ok(testnet.every((t) => t.decimals === 7 && t.contractId.startsWith('C')));
  assert.notEqual(testnet[0].contractId, getTokensForNetwork('stellar_mainnet')[0].contractId);
});

test('unknown network is not a token network', () => {
  assert.equal(isTokenNetwork('polygon'), false);
  assert.equal(isTokenNetwork(undefined), false);
  assert.equal(isTokenNetwork('stellar_testnet'), true);
});

test('invalid override JSON fails with clear message', () => {
  assert.throws(() => loadTokenRegistry('{not json'), /SUPPORTED_TOKENS_JSON is not valid JSON/);
  assert.throws(() => loadTokenRegistry('{"stellar_testnet":[{"symbol":"X"}]}'), /SUPPORTED_TOKENS_JSON is invalid/);
});

test('override adds and replaces entries by symbol', () => {
  const registry = loadTokenRegistry(JSON.stringify({ stellar_testnet: [
    { contractId: 'C' + 'A'.repeat(55), symbol: 'EURC', decimals: 7, name: 'Euro Coin' },
    { contractId: 'C' + 'B'.repeat(55), symbol: 'XLM', decimals: 7, name: 'Custom XLM' },
  ] }));
  assert.deepEqual(registry.stellar_testnet.map((t) => t.symbol), ['XLM', 'USDC', 'EURC']);
  assert.equal(registry.stellar_testnet[0].name, 'Custom XLM');
});

const mockRes = () => {
  const res: any = { statusCode: 0, body: null,
    status(code: number) { res.statusCode = code; return res; },
    json(body: unknown) { res.body = body; return res; } };
  return res;
};

test('route returns tokens for known network and 400 for unknown', async () => {
  const ok = mockRes();
  const listTokens = createListTokensHandler(async (_network, token) => ({
    ...token,
    ...(token.issuer ? { organizationName: 'Example Issuer' } : {}),
  }));
  await listTokens({ query: { network: 'stellar_testnet' } } as any, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.data.network, 'stellar_testnet');
  assert.equal(ok.body.data.tokens.length, 2);
  assert.equal(ok.body.data.tokens[1].organizationName, 'Example Issuer');
  const bad = mockRes();
  await listTokens({ query: { network: 'nope' } } as any, bad);
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.error.code, 'UNKNOWN_NETWORK');
});
