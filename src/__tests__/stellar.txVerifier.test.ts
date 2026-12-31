import test from 'node:test';
import assert from 'node:assert/strict';

import {
  StellarRpcError,
  StellarTxVerifier,
  type FetchLike,
} from '../services/stellar/stellarTxVerifier';

const makeJsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('StellarTxVerifier.getTransaction maps SUCCESS with ledger and createdAt', async () => {
  let capturedUrl = '';
  let capturedBody: any = null;

  const mockFetch: FetchLike = async (input, init) => {
    capturedUrl = String(input);
    capturedBody = JSON.parse(String(init?.body));
    return makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        status: 'SUCCESS',
        ledger: 123456,
        createdAt: 1700000000,
      },
    });
  };

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );
  const res = await verifier.getTransaction('abc123hash');

  assert.equal(capturedUrl, 'https://soroban-testnet.stellar.org');
  assert.equal(capturedBody.method, 'getTransaction');
  assert.deepEqual(capturedBody.params, { hash: 'abc123hash' });
  assert.equal(res.status, 'SUCCESS');
  assert.equal(res.ledger, 123456);
  assert.deepEqual(res.blockTimestamp, new Date(1700000000 * 1000));
});

test('StellarTxVerifier.getTransaction maps FAILED with string createdAt', async () => {
  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        status: 'FAILED',
        ledger: 999,
        createdAt: '1700000500',
      },
    });

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );
  const res = await verifier.getTransaction('failed_hash');

  assert.equal(res.status, 'FAILED');
  assert.equal(res.ledger, 999);
  assert.deepEqual(res.blockTimestamp, new Date(1700000500 * 1000));
});

test('StellarTxVerifier.getTransaction maps NOT_FOUND with null ledger and timestamp', async () => {
  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        status: 'NOT_FOUND',
      },
    });

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );
  const res = await verifier.getTransaction('missing_hash');

  assert.equal(res.status, 'NOT_FOUND');
  assert.equal(res.ledger, null);
  assert.equal(res.blockTimestamp, null);
});

test('StellarTxVerifier.getTransaction throws StellarRpcError on HTTP error', async () => {
  const mockFetch: FetchLike = async () => makeJsonResponse({}, 503);

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );

  await assert.rejects(
    () => verifier.getTransaction('hash1'),
    (err: unknown) => err instanceof StellarRpcError && /HTTP 503/.test(err.message)
  );
});

test('StellarTxVerifier.getTransaction throws StellarRpcError on JSON-RPC error', async () => {
  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32602, message: 'Invalid params' },
    });

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );

  await assert.rejects(
    () => verifier.getTransaction('hash1'),
    (err: unknown) =>
      err instanceof StellarRpcError && /Invalid params/.test(err.message)
  );
});

test('StellarTxVerifier.getTransaction throws StellarRpcError on network error', async () => {
  const mockFetch: FetchLike = async () => {
    throw new Error('ECONNREFUSED');
  };

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );

  await assert.rejects(
    () => verifier.getTransaction('hash1'),
    (err: unknown) =>
      err instanceof StellarRpcError && /ECONNREFUSED/.test(err.message)
  );
});

test('StellarTxVerifier.getTransaction throws StellarRpcError on unexpected status', async () => {
  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { status: 'UNKNOWN_STATE' },
    });

  const verifier = new StellarTxVerifier(
    'https://soroban-testnet.stellar.org',
    mockFetch
  );

  await assert.rejects(
    () => verifier.getTransaction('hash1'),
    (err: unknown) =>
      err instanceof StellarRpcError && /Unexpected/.test(err.message)
  );
});
