/**
 * Stream lifecycle status, mirroring the `StreamStatus` enum in
 * `indexer/streams/schema.graphql`.
 */
export enum StreamStatus {
  ACTIVE = "ACTIVE",
  CANCELLED = "CANCELLED",
  COMPLETED = "COMPLETED",
}

export const STREAM_STATUS_ENUM_NAME = "stream_status_enum";

export const STREAM_STATUS_VALUES: readonly string[] = Object.values(StreamStatus);
