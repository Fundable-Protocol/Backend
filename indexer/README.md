# Fundable Indexer Workspace

The Fundable Soroban indexer now lives inside the Backend repository under
`indexer/`. It remains a separate workspace so event ingestion, cursor handling,
domain schemas, and future GraphQL API code stay isolated from the Express API
in `src/`.

Use the repository root for dependency installation:

```bash
bun install
```

## Packages

- `common`: shared indexer infrastructure.
- `streams`: payment stream indexer domain.
- `distributions`: token distribution indexer domain.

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
`POLL_INTERVAL_MS`, `START_LEDGER`), and fails fast with a clear error when
required values are missing or malformed.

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
client, a TypeORM persistence layer (entities and repository), a poller, and an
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

The RPC endpoint must retain the requested ledgers. Stellar RPC typically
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
