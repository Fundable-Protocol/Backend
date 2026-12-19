import { readFileSync } from "node:fs";
import { commonPackage } from "@fundable-indexer/common";

export const distributionsSchemaSdl = readFileSync(
  new URL("../schema.graphql", import.meta.url),
  "utf-8",
);

export { ClaimAction } from "./db/entity/ClaimAction.js";
export {
  DistributionBatch,
  DistributionStatus,
} from "./db/entity/DistributionBatch.js";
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

export {
  type CreateBatchInput,
  type DistributionPersistence,
  DistributionRepository,
  type RecordClaimInput,
  type SetStatusInput,
} from "./db/repository.js";
export * from "./handlers/index.js";
