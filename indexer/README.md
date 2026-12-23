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

## Indexer Migration Workflow

Migrations run through Bun and the TypeORM CLI (no `ts-node` required). The
CLI loads `common/src/db/data-source.ts`, which reads the connection string
from `INDEXER_DATABASE_URL`.

1. Install dependencies from the repository root: `bun install`
2. Ensure `INDEXER_DATABASE_URL` is set in your environment (see the
   repository root `.env.example`).
3. Run migrations: `bun run --cwd indexer migration:run`
4. To revert the last migration: `bun run --cwd indexer migration:revert`
