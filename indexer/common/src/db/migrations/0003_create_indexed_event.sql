-- Required by EventRepository for replay deduplication.
CREATE TABLE IF NOT EXISTS indexed_event (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "contractId" varchar NOT NULL,
  "ledgerNumber" integer NOT NULL,
  "txHash" varchar NOT NULL,
  "eventIndex" integer NOT NULL,
  "processedAt" timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_indexed_event_identity
  ON indexed_event ("contractId", "ledgerNumber", "txHash", "eventIndex");
