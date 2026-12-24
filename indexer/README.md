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
