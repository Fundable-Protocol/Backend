import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StrKey,
  Transaction,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';

import {
  SorobanRpcSimulator,
  TokenMetadataError,
  TokenMetadataService,
} from '../services/stellar/tokenMetadata.service';

const VALID_CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 1));
const SECOND_CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 2));
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

function extractInvokedMethod(tx: Transaction): string {
  const op = tx.operations[0];
  if (!op || op.type !== 'invokeHostFunction') {
    throw new Error('Expected invokeHostFunction operation');
  }
  const invokeContract = op.func.invokeContract;
  const args =
    typeof invokeContract === 'function'
      ? (invokeContract as () => { functionName: unknown }).call(op.func)
      : (invokeContract as { functionName: unknown });
  const functionName = args.functionName;
  return typeof functionName === 'function'
    ? (functionName as () => { toString(): string }).call(args).toString()
    : String(functionName);
}

function makeSuccessResponse(
  retval: xdr.ScVal
): rpc.Api.SimulateTransactionSuccessResponse {
  return {
    id: 'sim-1',
    latestLedger: 100,
    events: [],
    transactionData: {},
    minResourceFee: '100',
    cost: { cpuInsns: '0', memBytes: '0' },
    result: {
      auth: [],
      retval,
    },
  } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
}

function makeErrorResponse(
  error: string
): rpc.Api.SimulateTransactionErrorResponse {
  return {
    id: 'sim-err',
    latestLedger: 100,
    events: [],
    error,
  } as unknown as rpc.Api.SimulateTransactionErrorResponse;
}

test('TokenMetadataService returns typed metadata for a valid SEP-41 token contract', async () => {
  const invokedMethods: string[] = [];
  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction(tx: Transaction) {
      const method = extractInvokedMethod(tx);
      invokedMethods.push(method);

      if (method === 'decimals') {
        return makeSuccessResponse(nativeToScVal(7, { type: 'u32' }));
      }
      if (method === 'symbol') {
        return makeSuccessResponse(nativeToScVal('USDC', { type: 'string' }));
      }
      if (method === 'name') {
        return makeSuccessResponse(
          nativeToScVal('USD Coin', { type: 'string' })
        );
      }
      return makeErrorResponse(`unexpected method ${method}`);
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
    cacheTtlMs: 60_000,
  });

  const metadata = await service.getTokenMetadata(VALID_CONTRACT_ID);

  assert.deepEqual(metadata, {
    contractId: VALID_CONTRACT_ID,
    network: TESTNET_PASSPHRASE,
    decimals: 7,
    symbol: 'USDC',
    name: 'USD Coin',
  });
  assert.deepEqual(invokedMethods.sort(), ['decimals', 'name', 'symbol']);
});

test('TokenMetadataService caches results per (network, contractId) and respects TTL', async () => {
  let simulationCalls = 0;
  let currentTime = 1_000;

  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction(tx: Transaction) {
      simulationCalls += 1;
      const method = extractInvokedMethod(tx);
      if (method === 'decimals') {
        return makeSuccessResponse(nativeToScVal(7, { type: 'u32' }));
      }
      if (method === 'symbol') {
        return makeSuccessResponse(nativeToScVal('XLM', { type: 'string' }));
      }
      return makeSuccessResponse(nativeToScVal('Stellar Lumens', { type: 'string' }));
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
    cacheTtlMs: 10_000,
    now: () => currentTime,
  });

  // First call: cache miss -> 3 RPC calls
  const first = await service.getTokenMetadata(VALID_CONTRACT_ID);
  assert.equal(simulationCalls, 3);

  // Second call within TTL: cache hit -> 0 additional RPC calls
  currentTime = 5_000;
  const second = await service.getTokenMetadata(VALID_CONTRACT_ID);
  assert.equal(simulationCalls, 3);
  assert.deepEqual(second, first);

  // Different network for same contractId: cache miss -> 3 additional RPC calls
  const mainnetResult = await service.getTokenMetadata(VALID_CONTRACT_ID, {
    network: MAINNET_PASSPHRASE,
  });
  assert.equal(simulationCalls, 6);
  assert.equal(mainnetResult.network, MAINNET_PASSPHRASE);

  // Different contractId on same network: cache miss -> 3 additional RPC calls
  await service.getTokenMetadata(SECOND_CONTRACT_ID);
  assert.equal(simulationCalls, 9);

  // After TTL expires: cache miss -> 3 additional RPC calls
  currentTime = 12_000;
  await service.getTokenMetadata(VALID_CONTRACT_ID);
  assert.equal(simulationCalls, 12);
});

test('TokenMetadataService throws typed NOT_A_TOKEN_CONTRACT error when simulation fails', async () => {
  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction() {
      return makeErrorResponse('HostError: Error(Contract, #1) missing function decimals');
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
  });

  await assert.rejects(
    () => service.getTokenMetadata(VALID_CONTRACT_ID),
    (err: unknown) => {
      assert.ok(err instanceof TokenMetadataError);
      assert.equal(err.code, 'NOT_A_TOKEN_CONTRACT');
      assert.equal(err.contractId, VALID_CONTRACT_ID);
      assert.equal(err.network, TESTNET_PASSPHRASE);
      return true;
    }
  );
});

test('TokenMetadataService throws typed NOT_A_TOKEN_CONTRACT error for non-SEP-41 return types', async () => {
  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction(tx: Transaction) {
      const method = extractInvokedMethod(tx);
      if (method === 'decimals') {
        return makeSuccessResponse(nativeToScVal('not-a-number', { type: 'string' }));
      }
      return makeSuccessResponse(nativeToScVal('TOKEN', { type: 'string' }));
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
  });

  await assert.rejects(
    () => service.getTokenMetadata(VALID_CONTRACT_ID),
    (err: unknown) => {
      assert.ok(err instanceof TokenMetadataError);
      assert.equal(err.code, 'NOT_A_TOKEN_CONTRACT');
      return true;
    }
  );
});

test('TokenMetadataService throws typed INVALID_CONTRACT_ID error without calling RPC', async () => {
  let called = false;
  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction() {
      called = true;
      return makeErrorResponse('should not be called');
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
  });

  await assert.rejects(
    () => service.getTokenMetadata('NOT_A_VALID_CONTRACT'),
    (err: unknown) => {
      assert.ok(err instanceof TokenMetadataError);
      assert.equal(err.code, 'INVALID_CONTRACT_ID');
      return true;
    }
  );
  assert.equal(called, false);
});

test('TokenMetadataService throws typed RPC_ERROR when RPC transport fails', async () => {
  const mockServer: SorobanRpcSimulator = {
    async simulateTransaction() {
      throw new Error('ECONNREFUSED');
    },
  };

  const service = new TokenMetadataService({
    server: mockServer,
    networkPassphrase: TESTNET_PASSPHRASE,
  });

  await assert.rejects(
    () => service.getTokenMetadata(VALID_CONTRACT_ID),
    (err: unknown) => {
      assert.ok(err instanceof TokenMetadataError);
      assert.equal(err.code, 'RPC_ERROR');
      return true;
    }
  );
});
