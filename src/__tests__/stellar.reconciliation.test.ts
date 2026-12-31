import './helpers/testEnv';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DistributionService,
  InvalidDistributionTransitionError,
} from '../components/v1/distribution/distribution.service';
import type DistributionEntity from '../components/v1/distribution/distribution.entity';
import { DistributionStatus, DistributionType, Network } from '../types/enums';
import {
  StellarDistributionReconciliationJob,
  StellarTxVerifier,
  type FetchLike,
} from '../services/stellar';

const makeAtomicRepo = () => {
  const data: DistributionEntity[] = [];

  const repo = {
    data,
    async findOne(arg: any) {
      const where = arg?.where ?? {};
      return (
        data.find((d) =>
          Object.keys(where).every((k) => (d as any)[k] === where[k])
        ) ?? null
      );
    },
    async find(arg?: any) {
      const take = arg?.take ?? data.length;
      return data.slice(0, take);
    },
    create(partial: Partial<DistributionEntity>) {
      return { ...partial } as DistributionEntity;
    },
    async save(entity: any) {
      const e = { ...entity };
      if (!e.id) e.id = `dist_${data.length + 1}`;
      if (!e.createdAt) e.createdAt = new Date();
      const idx = data.findIndex((d) => d.id === e.id);
      if (idx >= 0) data[idx] = e;
      else data.push(e);
      return e;
    },
    async update(criteria: any, partial: Partial<DistributionEntity>) {
      let affected = 0;
      for (let i = 0; i < data.length; i += 1) {
        const row = data[i];
        const matches = Object.keys(criteria).every(
          (k) => (row as any)[k] === criteria[k]
        );
        if (matches) {
          data[i] = { ...row, ...partial };
          affected += 1;
        }
      }
      return { affected };
    },
  };

  return repo;
};

const makeDistribution = (
  overrides: Partial<DistributionEntity> = {}
): DistributionEntity =>
  ({
    id: 'dist_stellar_1',
    userAddress: 'gabc123',
    transactionHash: 'tx_hash_1',
    tokenAddress: 'cdef456',
    tokenSymbol: 'USDC',
    tokenDecimals: 7,
    totalAmount: '100',
    feeAmount: '1',
    usdRate: '1',
    totalUsdAmount: '100',
    totalRecipients: 2,
    distributionType: DistributionType.AIRDROP,
    chainName: 'stellar',
    status: DistributionStatus.PROCESSING,
    blockNumber: null,
    blockTimestamp: null,
    network: Network.TESTNET,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    metadata: null,
    generateId() {},
    ...overrides,
  }) as DistributionEntity;

const makeJsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('Reconciliation job moves processing Stellar distribution to completed on SUCCESS', async () => {
  const repo = makeAtomicRepo();
  repo.data.push(makeDistribution());
  const service = new DistributionService(repo as any);

  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        status: 'SUCCESS',
        ledger: 42000,
        createdAt: 1700000000,
      },
    });

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const job = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
  });

  const summary = await job.runOnce();

  assert.equal(summary.checked, 1);
  assert.equal(summary.completed, 1);
  assert.equal(repo.data[0].status, DistributionStatus.COMPLETED);
  assert.equal(repo.data[0].blockNumber, 42000);
  assert.deepEqual(repo.data[0].blockTimestamp, new Date(1700000000 * 1000));
});

test('Reconciliation job moves processing Stellar distribution to failed on FAILED', async () => {
  const repo = makeAtomicRepo();
  repo.data.push(makeDistribution({ metadata: { batchId: 'b1' } }));
  const service = new DistributionService(repo as any);

  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: {
        status: 'FAILED',
        ledger: 42001,
        createdAt: 1700000100,
      },
    });

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const job = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
  });

  const summary = await job.runOnce();

  assert.equal(summary.checked, 1);
  assert.equal(summary.failed, 1);
  assert.equal(repo.data[0].status, DistributionStatus.FAILED);
  assert.equal(repo.data[0].blockNumber, 42001);
  assert.deepEqual(repo.data[0].blockTimestamp, new Date(1700000100 * 1000));
  assert.equal(repo.data[0].metadata?.batchId, 'b1');
  assert.match(String(repo.data[0].metadata?.failureReason), /failed/i);
});

test('Reconciliation job leaves distribution in processing on NOT_FOUND before timeout', async () => {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const repo = makeAtomicRepo();
  repo.data.push(makeDistribution({ createdAt }));
  const service = new DistributionService(repo as any);

  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { status: 'NOT_FOUND' },
    });

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const job = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
    now: () => createdAt.getTime() + 30_000,
  });

  const summary = await job.runOnce();

  assert.equal(summary.checked, 1);
  assert.equal(summary.pending, 1);
  assert.equal(repo.data[0].status, DistributionStatus.PROCESSING);
});

test('Reconciliation job marks distribution failed with reason in metadata after timeout', async () => {
  const createdAt = new Date('2026-01-01T00:00:00.000Z');
  const repo = makeAtomicRepo();
  repo.data.push(makeDistribution({ createdAt }));
  const service = new DistributionService(repo as any);

  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { status: 'NOT_FOUND' },
    });

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const job = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
    now: () => createdAt.getTime() + 65_000,
  });

  const summary = await job.runOnce();

  assert.equal(summary.checked, 1);
  assert.equal(summary.timedOut, 1);
  assert.equal(summary.failed, 1);
  assert.equal(repo.data[0].status, DistributionStatus.FAILED);
  assert.match(String(repo.data[0].metadata?.failureReason), /timed out/i);
});

test('Reconciliation job ignores non-Stellar (EVM) distributions', async () => {
  const repo = makeAtomicRepo();
  repo.data.push(
    makeDistribution({ id: 'dist_evm', chainName: 'ethereum' }),
    makeDistribution({ id: 'dist_polygon', chainName: 'polygon' })
  );
  const service = new DistributionService(repo as any);

  let fetchCalls = 0;
  const mockFetch: FetchLike = async () => {
    fetchCalls += 1;
    return makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { status: 'SUCCESS', ledger: 1, createdAt: 1700000000 },
    });
  };

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const job = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
  });

  const summary = await job.runOnce();

  assert.equal(summary.checked, 0);
  assert.equal(fetchCalls, 0);
});

test('Reconciliation is idempotent across multiple concurrent instances (no double transition)', async () => {
  const repo = makeAtomicRepo();
  repo.data.push(makeDistribution());
  const service = new DistributionService(repo as any);

  const mockFetch: FetchLike = async () =>
    makeJsonResponse({
      jsonrpc: '2.0',
      id: 1,
      result: { status: 'SUCCESS', ledger: 500, createdAt: 1700000000 },
    });

  const verifier = new StellarTxVerifier('https://rpc.example.com', mockFetch);
  const jobA = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
  });
  const jobB = new StellarDistributionReconciliationJob(verifier, service, {
    intervalMs: 1000,
    timeoutMs: 60_000,
  });

  const [summaryA, summaryB] = await Promise.all([
    jobA.runOnce(),
    jobB.runOnce(),
  ]);

  assert.equal(summaryA.completed + summaryB.completed, 1);
  assert.equal(repo.data[0].status, DistributionStatus.COMPLETED);
});

test('DistributionService.updateDistribution respects status transition guards', async () => {
  const repo = makeAtomicRepo();
  repo.data.push(
    makeDistribution({ id: 'dist_done', status: DistributionStatus.COMPLETED })
  );
  const service = new DistributionService(repo as any);

  await assert.rejects(
    () =>
      service.updateDistribution('dist_done', {
        status: DistributionStatus.PROCESSING,
      } as any),
    (err: unknown) => err instanceof InvalidDistributionTransitionError
  );
});
