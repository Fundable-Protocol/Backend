# Fundable Backend

This repository contains the Fundable Backend API and the Fundable Soroban
indexer scaffold. The API lives in `src/`; the indexer workspace lives in
`indexer/`. The repository uses **Bun** for package management and script
execution.

## Technologies Used

- TypeScript
- Bun
- Express
- PostgreSQL and TypeORM
- Node's built-in test runner with `c8` coverage
- Turborepo, Vitest, and Biome for the indexer workspace

---

## Before You Begin

Ensure you have the following installed on your system:

- Node.js 22.x
- Bun 1.3.8
- PostgreSQL 14+
- Docker and Docker Compose for local database workflows

---

## Development Setup

### Cross-platform notes (Linux, macOS, Windows)

The repository's task runner file is named **`Makefile`** (standard casing, not
`MakeFile`). On case-sensitive filesystems (Linux and macOS) `make` looks for
`Makefile` / `makefile`, so always run `make` from the repository root.

- **Linux / macOS**: `make` is usually pre-installed. If not, install GNU make
  (`sudo apt install make` on Debian/Ubuntu, `brew install make` on macOS).
- **Windows**: `make` is not bundled with Windows. Use one of:
  - **WSL** (recommended) — run the Linux commands below inside the WSL shell.
  - **Git Bash** — install GNU make (e.g. `choco install make` via Chocolatey)
    and run `make` from Git Bash.
  - **Chocolatey** — `choco install make` in PowerShell, then run `make` from
    PowerShell or Git Bash.
- **No `make` available?** Use the equivalent Bun scripts instead:
  `bun run setup`, `bun run db`, `bun run db-stop`, `bun run db-reset`,
  `bun run migrate`, `bun run migrate-revert`, `bun run migration-new`,
  `bun run migrate-docker`.

The `Makefile` targets (`setup`, `db`, `db-stop`, `db-reset`, `migrate`,
`migrate-revert`, `migration-new`, `migrate-docker`) mirror the `package.json`
script names and work out of the box on Linux and macOS.

### First-time setup

```bash
# 1. Copy environment config
cp .env.example .env

# 2. Start database + run migrations in one command
make setup
# or without Make (Windows without GNU make, or any platform):
bun run setup

# 3. (Optional) Seed sample development data
bun run db:seed

# 4. Start the dev server
bun run dev
```

### Seeding development data

```bash
bun run db:seed
```

Seeds deterministic sample users, linked wallets, default roles/permissions,
`FeeConfig` entries, a campaign, a donation, and a distribution for local
testing. It is idempotent — running it twice succeeds without duplicate key
errors — and it refuses to run when `NODE_ENV=production`, exiting safely
without modifying any data.

### Daily workflow

```bash
make db          # start database
bun run dev      # start API

make db-stop     # stop database when done
make db-reset    # wipe all data and start fresh
```

### Migrations

```bash
# Run pending migrations
make migrate

# Revert last migration
make migrate-revert

# Generate a new migration
make migration-new name=AddWalletTable

# Run migrations without local Node (uses Docker)
make migrate-docker
```

> On Windows without `make`, replace each `make <target>` above with
> `bun run <target>` (e.g. `bun run migrate`, `bun run migration-new`).

## Configuration

Copy `.env.example` to `.env` and edit values for your local environment.

The same root `.env.example` contains Backend API settings, Cairo/StarkNet
settings, and Soroban indexer settings. For a step-by-step Stellar Testnet
setup (Friendbot funding, contract IDs, and event verification), see
[docs/stellar-testnet.md](docs/stellar-testnet.md).

> Ensure sensitive keys are not committed to version control.

---

## API Documentation

An OpenAPI 3.1 specification covering the v1 API (campaigns, donations,
wallets, distributions, auth headers and error schemas) is served at
`/api/v1/docs/openapi.json`, with an interactive docs UI at `/api/v1/docs`.
Docs are enabled outside production by default; set `API_DOCS_ENABLED=true`
to enable them in production or `API_DOCS_ENABLED=false` to disable them
everywhere. The spec lives in `src/components/v1/docs/openapi.ts` and is
validated by `src/__tests__/openapi.docs.test.ts`.

## Distribution CSV Import

Distribution recipients can be imported from a CSV file. Send the CSV as the
request body to `POST /v1/distributions/:id/recipients/import` with
`Content-Type: text/csv`. The endpoint requires JWT auth and only the
distribution owner can import recipients.

The CSV must start with the header `address,amount`. Each row has one Stellar
address (G... or M...) and one positive amount with at most the distribution's
token decimal places. Duplicate addresses are rejected. Uploads default to a
maximum of 5000 rows and 1 MiB; use `DISTRIBUTION_IMPORT_MAX_ROWS` and
`DISTRIBUTION_IMPORT_MAX_BYTES` to change these limits.

The CSV row count must match `totalRecipients` and the amount total must match
`totalAmount`. On success, the recipients and an import timestamp are stored in
the distribution metadata. Invalid CSV returns `422` with row-level errors.

## Running the Application

1. Start the development server:

    ```bash
    bun run dev (This will start the API server with hot reloading enabled.)
    ```

2. To build and run for production: `bun run build && bun run start`

---

## Folder Structure

```plaintext
.
├── src/                                # Express Backend API
├── indexer/                            # Soroban indexer workspace
│   ├── common/                         # Shared indexer infrastructure
│   ├── streams/                        # Payment stream indexer domain
│   └── distributions/                  # Distribution indexer domain
├── .github/                            # PR and issue templates
├── docs/plans/                         # Design and implementation plans
├── docker-compose.yml
├── package.json
└── bun.lock
```

API source layout:

```plaintext
src/
├── __tests__/                         # Test files
├── appMiddlewares/                    # Main app files
├── components/                        # Folder containing version folder
    ├── v1/                            # Version 1
        ├── features/                  # Feature files
            ├── featureMiddleware/     # middlewares pertaining to feature
            ├── featureController/     # controllers pertaining to feature
            ├── featureRoutes/         # routes pertaining to feature
            ├── featureServices/       # Business logic and services pertaining to feature
            ├── featureValidation/     # Validation pertaining to feature
        └── routes.v1.ts               # V1 routes file

├── config/                            # Configuration files
├── migrations/                        # Database migration files
├── scripts/                           # App Scripts files
├── services/                          # App Services files
├── types/                             # Configuration files
├── utils/                             # Utility functions
├── .env.example                       # environment file to duplicate
└── index.ts                           # Application entry point

```

---

## TypeORM and Database Setup

1. Update the database configuration in `.env`.

2. Run migrations to set up the database schema:

    ```bash
    bun run run-migration
    ```

3. PostgreSQL SSL: in production/staging the database connection uses SSL
   and validates the server certificate by default. Configure it with
   `DATABASE_SSL` (explicit on/off), `DATABASE_SSL_CA` (custom CA
   certificate in PEM form; `\n` escapes are supported for single-line env
   values), and `DATABASE_SSL_REJECT_UNAUTHORIZED` (defaults to `true`;
   setting it to `false` disables TLS verification and should only be a
   deliberate, temporary override). Local development needs no SSL settings.

4. If you need to create a new migration:

    ```bash
    bun run generate-migration <MigrationName>
    ```

---

## Adding a New Entity and Controller

1. Create a new entity in `src/components/v1/feature/feature.entities.ts`:

    ```typescript
    // src/components/v1/feature/feature.entities.ts
    import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

    @Entity('feature')
    export class (FeatureName) {
        @PrimaryGeneratedColumn()
        id: number;

        @Column()
        name: string;

        @Column()
        email: string;
    }
    ```

2. Generate and run the migration for the new entity:

    ```bash
    bun run generate-migration <MigrationName>
    bun run run-migration
    ```

---

## Testing

To run tests, use the following command:

```bash
bun run test
```

Tests are located in `src/__tests__` and run with Node's test runner (`node --test`) + coverage (`c8`).

---

## OpenTelemetry Tracing (Optional)

Distributed tracing for HTTP (Express) and PostgreSQL (`pg`) is disabled by default and has no overhead when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset.

### Local Jaeger Setup

1. Start a local Jaeger all-in-one container with OTLP HTTP enabled:

    ```bash
    docker run --rm --name jaeger \
      -p 16686:16686 \
      -p 4318:4318 \
      jaegertracing/all-in-one:latest
    ```

2. Set the OTLP endpoint in your `.env` (or environment):

    ```env
    OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
    # Optional service name override (defaults to fundable-backend)
    OTEL_SERVICE_NAME=fundable-backend
    ```

3. Start the API server and send a request that hits the database:

    ```bash
    bun run dev
    ```

4. Open the Jaeger UI at `http://localhost:16686`, select the `fundable-backend` service, and click **Find Traces** to inspect HTTP and PostgreSQL (`pg`) spans.

> Only trace export is enabled; metrics and logs export are out of scope.

## Indexer

The Fundable Soroban indexer lives in `indexer/`. It is a Bun/Turborepo
workspace with:

- `indexer/common`: shared indexer infrastructure.
- `indexer/streams`: payment stream indexer domain.
- `indexer/distributions`: token distribution indexer domain.

Useful commands from the repository root:

```bash
bun run indexer:type-check
bun run indexer:test
bun run indexer:lint
```

Read `indexer/README.md`, `indexer/INDEXER_GUIDELINES.md`, and
[docs/stellar-testnet.md](docs/stellar-testnet.md) before working on
indexer issues or connecting to Stellar Testnet.

## Contributing

Read `CONTRIBUTING.md` and use the root `.github` issue and PR templates. They
cover both Backend API and indexer work. Keep PRs scoped to one issue, avoid
generated files, and run the verification commands listed in the PR template.

---

## API: Create Campaign (Cairo)

**POST** `/api/v1/campaigns` (JWT required)

Request body:

```json
{
    "campaign_ref": "ABCDE",
    "target_amount": "1000",
    "donation_token": "0x1"
}
```

Notes:

- Rate limit: max **5** campaign creations per user per hour.
- Auth: send `Authorization: Bearer <JWT>` and include a `walletAddress` (or `address`) claim in the token.

### Cairo/StarkNet config (non-mock)

Set these env vars to enable real on-chain calls:

- `CAIRO_RPC_URL`
- `CAIRO_ACCOUNT_ADDRESS`
- `CAIRO_PRIVATE_KEY`
- `CAIRO_FACTORY_CONTRACT_ADDRESS`

Optional:

- `CAMPAIGN_CREATED_EVENT_KEY` (event key to extract `campaign_id` from the tx receipt; otherwise falls back to tx hash)

### Soroban config

Set `CHAIN_BACKEND=soroban` to use the Soroban campaign client. Configure
`SOROBAN_RPC_URL`, `STELLAR_NETWORK_PASSPHRASE`,
`SOROBAN_CAMPAIGN_CONTRACT_ID`, and `SOROBAN_SECRET_KEY`. Soroban campaign
amounts are positive `i128` values and donation tokens must be Stellar contract
addresses. The client follows the existing Cairo call shape:
`create_campaign(campaignRef, targetAmount, donationToken)`. The configured
Soroban contract must expose this interface; no campaign contract is included
in the Soroban contracts repository.

### Mock mode (local)

For local development without a chain connection:

- `CAIRO_MOCK=true`

---

## API: List Wallets

**GET** `/api/v1/wallets` (JWT + admin required)

Returns a list of all wallets in the system.

Request:

```bash
curl -H "Authorization: Bearer <JWT_TOKEN>" http://localhost:3000/api/v1/wallets
```

Response (Success - 200):

```json
{
    "success": true,
    "data": [
        {
            "id": "wallet-uuid",
            "address": "0x123abc...",
            "network": "ETHEREUM",
            "chainId": "1",
            "chainName": "Ethereum",
            "balance": "100.50",
            "createdAt": "2026-06-29T10:00:00.000Z",
            "updatedAt": "2026-06-29T10:00:00.000Z"
        }
    ]
}
```

Response (Error - 401 Unauthorized):

```json
{
    "success": false,
    "error": {
        "code": "AUTH_MISSING_TOKEN",
        "message": "Missing authentication token",
        "details": {}
    }
}
```

Response (Error - 500 Internal Server Error):

```json
{
    "success": false,
    "error": {
        "code": "WALLET_LIST_FAILED",
        "message": "Failed to retrieve wallets",
        "details": { "reason": "..." }
    }
}
```

Notes:

- Requires valid JWT token in `Authorization: Bearer <token>` header
- Returns empty array if no wallets exist
- Includes wallet address, network, chain info, and balance

---

### Any challenges? Reach out!

## Webhooks

Authenticated integrators manage subscriptions at `/api/v1/webhooks`
(`POST`, `GET`, `GET /:id`, `PATCH /:id`, `DELETE /:id`). Events:
`distribution.created`, `distribution.status_changed`, `donation.created`,
`donation.status_changed`. Private and loopback URLs are rejected.

Each delivery is a JSON `POST` with headers `X-Fundable-Event`,
`X-Fundable-Timestamp` (unix seconds) and `X-Fundable-Signature`.
The signature is `sha256=` plus the hex HMAC-SHA256 of
`<timestamp>.<raw request body>` keyed with the subscription secret.
Verify it before trusting the payload, for example in Node:

```js
import { createHmac, timingSafeEqual } from 'crypto';
const expected = 'sha256=' + createHmac('sha256', secret)
  .update(`${timestamp}.${rawBody}`).digest('hex');
const valid = expected.length === signature.length &&
  timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
```

Failed deliveries retry with exponential backoff up to
`WEBHOOK_MAX_ATTEMPTS` attempts (default 5), starting at
`WEBHOOK_RETRY_BASE_MS` (default 30000). Due retries are processed by
`WebhookService.processDueDeliveries()`.
