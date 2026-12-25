import { commonPackage } from "@fundable-indexer/common";

export { ClaimAction } from "./db/entity/ClaimAction.js";
export { DistributionBatch } from "./db/entity/DistributionBatch.js";
export {
  DISTRIBUTION_BATCH_STATUSES,
  type DistributionBatchStatus,
  isDistributionBatchStatus,
} from "./db/status.js";

export const distributionsPackage = {
  name: "@fundable-indexer/distributions",
  role: "distribution-indexer",
  common: commonPackage.name,
} as const;

export { DistributionStatus } from "./db/entity/DistributionBatch.js";
export {
  buildDistributionsDataSourceOptions,
  createDistributionsDataSource,
  distributionsDataSource,
} from "./db/data-source.js";

export { ClaimAction } from "./db/entity/ClaimAction.js";
export { DistributionBatch, DistributionStatus } from "./db/entity/DistributionBatch.js";
export { InitialDistributionsSchema1700000000001 } from "./db/migrations/00001_InitialDistributionsSchema.js";

export {
  type CreateBatchInput,
  type DistributionFilters,
  type DistributionListOptions,
  type DistributionPage,
  type DistributionSummary,
  type DistributionPersistence,
  DistributionRepository,
  type RecordClaimInput,
  type SetStatusInput,
} from "./db/repository.js";

export {
  DISTRIBUTION_BATCH_STATUSES,
  type DistributionBatchStatus,
  isDistributionBatchStatus,
} from "./db/status.js";

export * from "./handlers/index.js";