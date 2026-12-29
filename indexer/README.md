# Fundable Indexer Workspace

The Fundable Soroban indexer lives inside the Backend repository under
`indexer/`. It remains a separate workspace so event ingestion, cursor
handling, domain schemas, and the GraphQL API stay isolated from the Express
API in `src/`.

## Event flow

The high-level ingestion and query flow is:

```mermaid
flowchart LR
    RPC["Soroban RPC"] --> POLL["Indexer poller<br/>(indexer/common)"]
    POLL --> REG["Handler registry<br/>(indexer/common)"]
    REG --> STREAMS["Streams domain handlers<br/>(indexer/streams)"]
    REG --> DIST["Distributions domain handlers<br/>(indexer/distributions)"]
    STREAMS --> REPO["Shared repositories<br/>(indexer/common)"]
    DIST --> REPO
    REPO --> DB[("PostgreSQL")]
    DB --> GQL["GraphQL API<br/>(planned)"]
```

The `common` package owns shared RPC, polling, handler registration,
persistence, cursor, and utility infrastructure. The `streams` and
`distributions` packages own their respective schemas and domain handlers;
both may depend on `common`, but they must not depend on each other. The
GraphQL API is a separate, planned read layer over persisted data and does not
control ingestion.

## Event identity and replay safety

Each indexed event needs a deterministic identity built from its contract ID,
ledger number, transaction hash, and event index (or another deterministic
event position). Persisting this identity with a uniqueness constraint or
equivalent conflict handling prevents duplicate writes during retries,
restarts, backfills, and replays.

## Cursor safety

A cursor records completed indexing progress, not merely the latest ledger
observed. Advance it only after every event in the ledger range has been
processed successfully, preferably in the same transaction as the associated
event writes. A failed handler must cause a retry or a clear stop; it must never
be skipped by moving the cursor forward.

See [Indexer Guidelines](./INDEXER_GUIDELINES.md) for the detailed package
boundaries, event identity, cursor, idempotency, and testing rules.

## Packages

- `common`: shared indexer infrastructure.
- `streams`: payment stream indexer domain.
- `distributions`: token distribution indexer domain.
- `api`: Apollo Server GraphQL API that composes the domain schemas and queries PostgreSQL.

Domain packages may depend on `common`. They should not depend on each other.

## Root Commands

```bash
bun run indexer:type-check
bun run indexer:test
bun run indexer:lint
```

The nested `justfile` remains available for contributors who work from this
directory:

```bash
just type-check
just test
just lint
```

## Configuration

Indexer environment variables are documented in the repository root
`.env.example` under "Soroban indexer".

The `common` package exposes a validated config loader (`loadIndexerConfig`)
that reads these variables, parses numeric values (`INDEXER_PORT`,
`POLL_INTERVAL_MS`, `START_LEDGER`) and boolean flags (`ALLOW_LEDGER_GAP`,
default `false`), and fails fast with a clear error when required values are
missing or malformed.

## Ledger Retention & Historical Backfill

Soroban RPC nodes only retain a rolling window of recent ledgers (typically
24 hours to 7 days, depending on the provider's `ledgerRetentionWindow`). The
oldest ledger currently available on the node is reported as `oldestLedger` by
the RPC `getHealth` endpoint.

### Startup & Pre-Poll Retention Checks

Before starting indexing (`SorobanPoller.validateStartupLedger` /
`validateStartLedger`) and before each poll (`SorobanPoller.processLedgerRange`
when configured with `rpcClient`), the indexer compares the effective start
ledger (`storedCursor + 1` or `START_LEDGER`) against `oldestLedger` from
`getHealth`:

- **Inside the window (`startLedger >= oldestLedger`)**: polling proceeds
  normally from `startLedger`.
- **Older than the window (`startLedger < oldestLedger`), default
  (`ALLOW_LEDGER_GAP=false`)**: the indexer **fails fast** with
  `LedgerRetentionError` instead of looping on `getEvents` errors or silently
  skipping ledgers. The error reports the requested ledger, the RPC's
  `oldestLedger`, and the missing ledger range.
- **Explicit gap override (`ALLOW_LEDGER_GAP=true`)**: the poller clamps the
  start ledger forward to `oldestLedger` and logs a loud warning listing the
  skipped ledger range (`<startLedger>..<oldestLedger - 1>`). Only enable this
  when missing historical events is acceptable (for example, in local or
  staging environments) — it never skips ledgers by default.

### Backfilling Older History from an Archive Source

Automated archive backfill is not implemented in this workspace yet. When your
`START_LEDGER` or persisted cursor falls behind the live Soroban RPC's
`oldestLedger` and you need complete historical data without gaps:

1. **Identify the missing ledger range**: inspect the `LedgerRetentionError`
   output (or compare your stored cursor / `START_LEDGER` against `getHealth`'s
   `oldestLedger`) to determine the exact missing range
   `<startLedger>..<oldestLedger - 1>`.
2. **Pause the live indexer**: keep the live poller stopped while backfilling so
   concurrent writes do not race with cursor updates.
3. **Export or query events from an archive source**:
   - **Archive-backed / extended-retention Soroban RPC**: point a backfill run
     at a full-history or extended-retention Soroban RPC endpoint whose
     `oldestLedger <= startLedger`.
   - **Stellar History Archives (Galexie / Captive Core / CDP)**: extract
     historical `LedgerCloseMeta` for the missing ledger range from Stellar's
     public History Archive buckets (e.g., via `stellar-galexie` or Stellar
     Core captive-core) and filter for your contract IDs (`STREAMS_CONTRACT_IDS`,
     `DISTRIBUTIONS_CONTRACT_IDS`).
   - **Stellar Hubble (BigQuery)**: query the `contract_events` dataset for your
     contract IDs across `[startLedger, oldestLedger - 1]` and export the
     ordered events.
4. **Replay events idempotently and advance the cursor**:
   - Feed the archived events in ascending ledger/event order through the domain
     handlers (`indexer/streams`, `indexer/distributions`) into the same
     PostgreSQL database (`INDEXER_DATABASE_URL`). Because `EventRepository`
     enforces deterministic event identity (`contractId`, `ledgerNumber`,
     `txHash`, `eventIndex`), replaying overlapping boundary ledgers is safe and
     will not create duplicate records.
   - Update the persisted cursor to the last backfilled ledger (which must be
     `>= oldestLedger - 1` of your live Soroban RPC node, with slight overlap
     recommended).
5. **Resume live polling**: restart the indexer with `ALLOW_LEDGER_GAP=false`
   (the default) and confirm startup passes the `getHealth` retention check and
   catches up to `latestLedger`.

## Database & Migrations

Persistence uses PostgreSQL with [TypeORM](https://typeorm.io). Entities live
under each workspace's `src/db/entity/` (e.g. `common/src/db/entity/`,
`streams/src/db/entity/`, `distributions/src/db/entity/`), with the shared
`EventRepository` in `common/src/db/repository.ts`. Migrations are kept per
workspace under `src/db/migrations/`.

Poller progress is stored in the `ledger_cursor` table and accessed only
through `CursorRepository` in `common/src/db/cursor-repository.ts`. Call
`getCursor` to resume, `initializeCursor` to create a missing row, and
`updateCursor` to advance progress. `updateCursor` never moves a cursor
backward.

TypeORM relies on decorator metadata, which is enabled in `tsconfig.base.json`
via `experimentalDecorators` and `emitDecoratorMetadata`.

## GraphQL API
8
The `api` package runs an Apollo Server over the indexed PostgreSQL data. It
composes the domain `schema.graphql` files, adds shared filter, pagination, and
sorting types, and resolves queries through TypeORM repositories.

Run the API from this directory:

```bash
INDEXER_DATABASE_URL=postgres://user:pass@localhost:5432/fundable_indexer bun run --cwd api start
```

The server listens on `INDEXER_PORT` (default `4000`) at `127.0.0.1`. Queries
support cursor-based pagination (`first`/`after`), basic filters, and explicit
sorting for streams, distribution batches, and claims.
### Distributions Migrations

The distributions indexer manages `distribution_batch` and
`distribution_claim_action` through TypeORM (`indexer/distributions/src/db/migrations/`
and `indexer/distributions/src/db/data-source.ts`).

1. Configure `INDEXER_DATABASE_URL` (or the `INDEXER_DATABASE_*` variables from
   the root `.env.example`).
2. Run pending distributions migrations from the repository root:

```bash
bun run --cwd indexer/distributions migration:run
```

3. Inspect or revert the latest distributions migration:

```bash
bun run --cwd indexer/distributions migration:show
bun run --cwd indexer/distributions migration:revert
```

## Status

This workspace provides the indexer foundation — validated config, a Soroban RPC
client, a TypeORM persistence layer (entities and repository8), a poller, and an
event-handler registry, plus the streams and distributions handlers and the
Apollo GraphQL API package.
# Indexer Migration Workflow
event-handler registry, plus the streams and distributions handlers. The GraphQL
API is planned but not yet implemented.

codex/issue-114-ledger-backfill
# Indexer Migration Workflow

To run migrations for the indexer:
1. Ensure INDEXER_DATABASE_URL is set in your .env.
2. Run: 'bun run migration:run'
3. To revert: 'bun run migration:revert'

## Ledger backfill and replay

From the `indexer/` directory, run

```bash
bun run backfill --domain=streams --from=100000 --to=100500 --batch-size=100
bun run backfill --domain=distributions --from=100000 --to=100500
```

Both endpoints are inclusive. The default batch size is 100 ledgers and the
maximum is 10000. The command requires `SOROBAN_RPC_URL`,
`INDEXER_DATABASE_URL`, and the selected domain's comma-separated
`STREAMS_CONTRACT_IDS` or `DISTRIBUTIONS_CONTRACT_IDS`. Set these in the
environment or load the repository's environment file when invoking Bun from
`indexer/` using `bun --env-file=../.env run backfill ...`. The database must
already have the domain tables. Apply the indexed-event migration if it is not
already present, for example from indexer/:

```bash
psql "$INDEXER_DATABASE_URL" -f common/src/db/migrations/0003_create_indexed_event.sql
```

The RPC endpoint must retain the requested ledgers. Stellar8 RPC typically
serves a limited history, so use an endpoint with sufficient retention.
Backfill processes events in ledger order and skips identities already recorded
in `indexed_event`. Each new event and its domain writes share a transaction.
A failed event stops the run and can be retried by rerunning the range.
The stream and distribution handlers claim events and write their domain
changes in the same transaction when supplied with an `EventRepository`.
Use that repository for live processing as well as backfill. Custom event
stores without `processOnce` retain the legacy non-atomic behavior and must
not be used for overlapping live processing and backfill.

Backfill never updates the live forward-polling cursor, even when the requested
range is newer than that cursor. Replaying a range fills missing events and
skips previously indexed events. Rebuilding already indexed derived data after
a schema change requires a separate, coordinated migration.

### PostgreSQL integration test

Set `INDEXER_TEST_DATABASE_URL` to a disposable PostgreSQL test database and run
`bun x vitest run indexer/common/src/db/repository.integration.test.ts` from
the repository root. The test creates and removes its own randomly named schema
and checks concurrent claims and rollback. Without that variable, it is skipped.

For a read-only RPC integration check, set `INDEXER_TEST_RPC_URL`,
`INDEXER_TEST_CONTRACT_IDS`, `INDEXER_TEST_FROM`, and `INDEXER_TEST_TO` to a
retained range containing at least one event. Run
`bun x vitest run indexer/common/src/backfill/rpc.integration.test.ts` from
the repository root. The test is skipped when these settings are absent.
## Indexer Migration Workflow

## Event polling

Use `EventPollingRunner` from `@fundable-indexer/common` with an initialized
`CursorRepository` and a `HandlerRegistry` containing the domain handlers.

```ts
const runner = new EventPollingRunner({
  source: "testnet",
  domain: "streams",
  contractIds: [streamContractId],
  cursorStore: new CursorRepository(dataSource),
  registry,
  startLedger: 100,
  batchSize: 100,
});

await runner.run({
  intervalMs: 5000,
  signal: abortController.signal,
  onError: (error) => logger.error(error),
});
```

`startLedger` is inclusive and is required for a new or empty cursor. Existing
cursors resume at the next ledger. Use a distinct source/domain pair for each
independent stream of events and run one poller per pair. Each poll processes
at most `batchSize` ledgers, bounded by the latest ledger reported by RPC.

A failed handler, RPC request, incomplete page set, or cursor write leaves the
range eligible for replay. Handlers should tolerate replay because earlier
events may already have been processed when a later event fails. Events with
no matching handler are ignored. `pollOnce()` runs a single range and returns
a `PollResult`; `run()` retries at the configured interval until aborted.
Migrations run through Bun and the TypeORM CLI (no `ts-node` required). The
CLI loads `common/src/db/data-source.ts`, which reads the connection string
from `INDEXER_DATABASE_URL`.

1. Install dependencies from the repository root: `bun install`
2. Ensure `INDEXER_DATABASE_URL` is set in your environment (see the
   repository root `.env.example`).
3. Run migrations: `bun run --cwd indexer migration:run`
4. To revert the last migration: `bun run --cwd indexer migration:revert`
=======

## Structured Logging

Indexer packages use the shared JSON structured logger from `@fundable-indexer/common`
(`createLogger` / `logger`), which honors `INDEXER_LOG_LEVEL` (`error` | `warn` | `info` | `debug`,
default `info`). Biome enforces `suspicious.noConsole` across `indexer/` (excluding `indexer/scripts/`),
so `bun run indexer:lint` fails if `console.*` calls are reintroduced into indexer source files.

## Postgres Advisory-Lock Guard

To prevent multiple replicas (e.g. during rolling deployments or accidental horizontal scaling)
from polling and writing the same domain concurrently, workers acquire a session-scoped
PostgreSQL advisory lock via `PostgresAdvisoryLock` (`SELECT pg_try_advisory_lock($1)`) on
startup using a dedicated `QueryRunner`:

| Domain | Stable Advisory Lock Key |
| --- | --- |
| `streams` | `1001001` |
| `distributions` | `1001002` |

- **Conflict mode (`onConflict`)**:
  - `"wait"` (default): logs `advisory-lock-busy` and retries every `retryIntervalMs` until the lock becomes available.
  - `"exit"`: throws `AdvisoryLockNotAcquiredError` immediately so the standby replica can exit.
- **Connection loss**: If the dedicated Postgres session emits `error`/`end` or fails its optional
  heartbeat (`SELECT 1`), the lock marks itself lost and invokes `onLockLost`, immediately stopping
  the `SorobanPoller`.
- **Shutdown**: `release()` executes `pg_advisory_unlock($1)` and releases the dedicated session.

## Graceful Shutdown

`SorobanPoller.stop()` prevents any new ledger range from starting and waits for the currently
executing range to finish before resolving. Domain entrypoints (`startStreamsWorker` in
`@fundable-indexer/streams` and `startDistributionsWorker` in `@fundable-indexer/distributions`)
install `SIGTERM`/`SIGINT` handlers via `createGracefulShutdown`:

1. Calls `poller.stop()` to finish any in-flight ledger range.
2. Releases the domain `PostgresAdvisoryLock`.
3. Closes the TypeORM `DataSource` (`destroy()`).
4. Exits with code `0` if cleanup finishes within `timeoutMs` (default `30000` ms), or forces
   exit with code `1` if the timeout is exceeded.

## Refreshing Testnet `getEvents` Fixtures

Captured Soroban testnet `getEvents` fixtures live under `indexer/streams/test/fixtures/` and
`indexer/distributions/test/fixtures/` and contain only public testnet data. To refresh them from
Stellar Testnet RPC:

```bash
STREAMS_CONTRACT_IDS=<streams-contract-id> \
DISTRIBUTIONS_CONTRACT_IDS=<distributions-contract-id> \
SOROBAN_RPC_URL=https://soroban-testnet.stellar.org \
bun run indexer/scripts/capture-fixtures.ts
```

Optional environment variables:
- `START_LEDGER`: explicit starting ledger sequence (defaults to `latestLedger - LOOKBACK_LEDGERS`).
- `LOOKBACK_LEDGERS`: number of ledgers to scan back when `START_LEDGER` is omitted (default `10000`).
