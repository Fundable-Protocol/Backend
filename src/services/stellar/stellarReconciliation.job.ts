import { DistributionStatus } from '../../types/enums';
import type DistributionEntity from '../../components/v1/distribution/distribution.entity';
import type { DistributionService } from '../../components/v1/distribution/distribution.service';
import logger from '../../utils/logger';
import type { StellarTxVerifier } from './stellarTxVerifier';

export interface StellarReconciliationJobOptions {
  intervalMs: number;
  timeoutMs: number;
  batchSize?: number;
  now?: () => number;
}

export interface ReconciliationRunSummary {
  checked: number;
  completed: number;
  failed: number;
  timedOut: number;
  pending: number;
  skipped: number;
  errors: number;
}

export function isStellarChain(chainName: string | null | undefined): boolean {
  if (!chainName) return false;
  const normalized = chainName.trim().toLowerCase();
  return normalized === 'stellar' || normalized.startsWith('stellar-') || normalized.startsWith('stellar_');
}

export class StellarDistributionReconciliationJob {
  private timer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;
  private readonly batchSize: number;
  private readonly now: () => number;

  constructor(
    private readonly verifier: StellarTxVerifier,
    private readonly distributionService: Pick<
      DistributionService,
      'findProcessingStellarDistributions' | 'reconcileDistributionStatus'
    >,
    private readonly options: StellarReconciliationJobOptions
  ) {
    this.batchSize = options.batchSize ?? 50;
    this.now = options.now ?? (() => Date.now());
  }

  start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.runOnce();
    }, this.options.intervalMs);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<ReconciliationRunSummary> {
    const summary: ReconciliationRunSummary = {
      checked: 0,
      completed: 0,
      failed: 0,
      timedOut: 0,
      pending: 0,
      skipped: 0,
      errors: 0,
    };

    if (this.isRunning) {
      return summary;
    }

    this.isRunning = true;
    try {
      const distributions =
        await this.distributionService.findProcessingStellarDistributions(
          this.batchSize
        );

      for (const distribution of distributions) {
        if (
          distribution.status !== DistributionStatus.PROCESSING ||
          !distribution.transactionHash ||
          !isStellarChain(distribution.chainName)
        ) {
          summary.skipped += 1;
          continue;
        }

        summary.checked += 1;
        await this.reconcileOne(distribution, summary);
      }
    } catch (error) {
      summary.errors += 1;
      logger.error(
        `Stellar distribution reconciliation cycle failed: ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      this.isRunning = false;
    }

    return summary;
  }

  private async reconcileOne(
    distribution: DistributionEntity,
    summary: ReconciliationRunSummary
  ): Promise<void> {
    const txHash = distribution.transactionHash;
    if (!txHash) {
      summary.skipped += 1;
      return;
    }

    try {
      const result = await this.verifier.getTransaction(txHash);

      if (result.status === 'SUCCESS') {
        const transitioned =
          await this.distributionService.reconcileDistributionStatus(
            distribution.id,
            DistributionStatus.COMPLETED,
            {
              blockNumber: result.ledger,
              blockTimestamp: result.blockTimestamp,
            }
          );

        if (transitioned) {
          summary.completed += 1;
        } else {
          summary.skipped += 1;
        }
        return;
      }

      if (result.status === 'FAILED') {
        const metadata = {
          ...(distribution.metadata ?? {}),
          failureReason: 'Transaction failed on Stellar network',
        };

        const transitioned =
          await this.distributionService.reconcileDistributionStatus(
            distribution.id,
            DistributionStatus.FAILED,
            {
              blockNumber: result.ledger,
              blockTimestamp: result.blockTimestamp,
              metadata,
            }
          );

        if (transitioned) {
          summary.failed += 1;
        } else {
          summary.skipped += 1;
        }
        return;
      }

      // NOT_FOUND: check timeout
      const createdAtMs =
        distribution.createdAt instanceof Date
          ? distribution.createdAt.getTime()
          : new Date(distribution.createdAt).getTime();
      const elapsedMs = this.now() - createdAtMs;

      if (elapsedMs >= this.options.timeoutMs) {
        const metadata = {
          ...(distribution.metadata ?? {}),
          failureReason: `Transaction verification timed out after ${this.options.timeoutMs}ms (NOT_FOUND on Stellar RPC)`,
        };

        const transitioned =
          await this.distributionService.reconcileDistributionStatus(
            distribution.id,
            DistributionStatus.FAILED,
            {
              metadata,
            }
          );

        if (transitioned) {
          summary.timedOut += 1;
          summary.failed += 1;
        } else {
          summary.skipped += 1;
        }
      } else {
        summary.pending += 1;
      }
    } catch (error) {
      summary.errors += 1;
      logger.error(
        `Error verifying Stellar transaction ${txHash} for distribution ${distribution.id}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
