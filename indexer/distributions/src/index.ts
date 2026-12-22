import { commonPackage } from "@fundable-indexer/common";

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

export { ClaimAction } from "./db/entity/ClaimAction.js";
export { DistributionBatch, DistributionStatus } from "./db/entity/DistributionBatch.js";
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
export * from "./handlers/index.js";
