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
## Indexer Migration Workflow

Migrations run through Bun and the TypeORM CLI (no `ts-node` required). The
CLI loads `common/src/db/data-source.ts`, which reads the connection string
from `INDEXER_DATABASE_URL`.

1. Install dependencies from the repository root: `bun install`
2. Ensure `INDEXER_DATABASE_URL` is set in your environment (see the
   repository root `.env.example`).
3. Run migrations: `bun run --cwd indexer migration:run`
4. To revert the last migration: `bun run --cwd indexer migration:revert`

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
