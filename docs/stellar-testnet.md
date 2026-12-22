# Local Stellar Testnet Setup

This guide walks contributors through configuring a working local Stellar
Testnet environment for the Fundable Backend and Soroban indexer workspace
(`indexer/`).

> **Scope:** This guide covers Stellar **Testnet** for local development and
> testing only. Mainnet deployment is intentionally out of scope.

---

## Prerequisites

Make sure you have the following installed:

- **Bun** `1.3.8` (`bun --version`)
- **Node.js** `22.x` (`node --version`)
- **Docker** and **Docker Compose** (or a local PostgreSQL 14+ instance)
- **curl** and **jq** (optional, for inspecting JSON responses)
- **Stellar CLI** (optional, recommended for key generation and contract calls):
  see the [Stellar CLI installation guide](https://developers.stellar.org/docs/tools/stellar-cli)

Install repository dependencies from the repository root:

```bash
bun install
```

---

## 1. Create and Fund a Stellar Testnet Account with Friendbot

You need a funded Stellar Testnet account (`G...` public key) to submit test
transactions against Fundable contracts and generate on-chain events.

### Option A: Using the Stellar CLI (recommended)

Generate a new testnet identity and fund it automatically through Friendbot:

```bash
stellar keys generate --global fundable-dev --network testnet --fund
```

Print the public address (`G...`):

```bash
stellar keys address fundable-dev
```

If you generated the key without `--fund`, fund it at any time with:

```bash
stellar keys fund fundable-dev --network testnet
```

### Option B: Using Stellar Laboratory + Friendbot HTTP API

1. Generate a testnet keypair at [Stellar Laboratory](https://lab.stellar.org/account/create)
   (switch the network selector to **Testnet**).
2. Fund the public key (`G...`) via Friendbot:

```bash
export STELLAR_PUBLIC_KEY="G..."
curl -sS "https://friendbot.stellar.org/?addr=${STELLAR_PUBLIC_KEY}"
```

> **Security:** Never commit secret keys (`S...`) or `.env` files to Git.
> Testnet keys should never be reused on Mainnet.

### Verify Account Funding

Confirm the account exists on Testnet with its starting 10,000 XLM balance:

```bash
curl -sS "https://horizon-testnet.stellar.org/accounts/${STELLAR_PUBLIC_KEY}" | jq '.balances'
```

You should see a native `XLM` balance of `10000.0000000`.

---

## 2. Find Fundable Testnet Contract IDs

Fundable's canonical Soroban Testnet deployments are published in the contracts
repository:

- **Source of truth:** [`deployed_contracts.json`](https://github.com/Fundable-Protocol/Fundable-Soroban-Contracts/blob/main/deployed_contracts.json) in `Fundable-Protocol/Fundable-Soroban-Contracts`

At the time of writing, the Testnet manifest lists the following contracts:

| Contract | Environment Variable | Current Testnet Contract ID |
| --- | --- | --- |
| `flow` (payment streams) | `STREAMS_CONTRACT_IDS` | `CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5` |
| `lockup` (vesting / lockup streams) | `STREAMS_CONTRACT_IDS` | `CANACGEUPGCXX7KOXYQVOHEJVVJCUFCS2X7F76PLX4NKR2ZGZDGAML5P` |
| `distributor` (token distributions) | `DISTRIBUTIONS_CONTRACT_IDS` | `CA5NDB4GKNIQDVUBJRUNRLZ45KRGFZ2BCALGW6VFDANDTKNRGEKNJRMQ` |
| `stream_nft` | Reference / auxiliary | `CA65VU3BVHT7DOB4RUNSSR56IZOYS5NVEYP4DXRZW562GVZGSKGS4OR4` |
| `router` | Reference / auxiliary | `CDDWNTP4WEXN2ZYZNBP5PZRFVJ2LJDKBSWO35HXKOQ7VAUAFBXRYPVA4` |
| `paymaster` | Reference / auxiliary | `CAL5A75FEO6MPAF5TBQULUOZ3W2JTWNPX3Y632MXYCKIRVPF24C64745` |

> **Testnet resets:** Stellar Testnet resets periodically (roughly quarterly).
> Always pull the latest values from
> [`deployed_contracts.json`](https://github.com/Fundable-Protocol/Fundable-Soroban-Contracts/blob/main/deployed_contracts.json)
> (or deploy your own contract from `Fundable-Protocol/Fundable-Soroban-Contracts`
> using `stellar contract deploy --network testnet`) if a contract ID returns
> `not found` on RPC.

---

## 3. Configure Required Environment Variables

1. Copy the root environment template:

   ```bash
   cp .env.example .env
   ```

2. Populate the **Soroban indexer** variables in `.env`:

   ```env
   # Soroban indexer runtime
   INDEXER_PORT=4000
   INDEXER_LOG_LEVEL=info

   # Indexer PostgreSQL connection
   INDEXER_DATABASE_URL=postgres://postgres:postgres@localhost:5432/fundable_indexer
   INDEXER_DATABASE_HOST=localhost
   INDEXER_DATABASE_PORT=5432
   INDEXER_DATABASE_USERNAME=postgres
   INDEXER_DATABASE_PASSWORD=postgres
   INDEXER_DATABASE_NAME=fundable_indexer
   INDEXER_DATABASE_SSL=false

   # Stellar Testnet RPC & network passphrase
   SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
   STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015

   # Polling & backfill cursor
   POLL_INTERVAL_MS=5000
   START_LEDGER=

   # Comma-separated Testnet contract IDs (from deployed_contracts.json)
   STREAMS_CONTRACT_IDS=CAEITTYIRQ4L3IVW2FEOVK5NB5UZBVH2LTNBC4NZ73PSHR46EA63V7V5,CANACGEUPGCXX7KOXYQVOHEJVVJCUFCS2X7F76PLX4NKR2ZGZDGAML5P
   DISTRIBUTIONS_CONTRACT_IDS=CA5NDB4GKNIQDVUBJRUNRLZ45KRGFZ2BCALGW6VFDANDTKNRGEKNJRMQ
   ```

### Variable Reference

| Variable | Required | Description |
| --- | --- | --- |
| `SOROBAN_RPC_URL` | Yes | Soroban JSON-RPC endpoint. Use `https://soroban-testnet.stellar.org` for Testnet. |
| `STELLAR_NETWORK_PASSPHRASE` | Yes | Network passphrase. Must be `Test SDF Network ; September 2015` on Testnet. |
| `STREAMS_CONTRACT_IDS` | Yes (streams) | Comma-separated `C...` contract IDs for payment stream contracts. |
| `DISTRIBUTIONS_CONTRACT_IDS` | Yes (distributions) | Comma-separated `C...` contract IDs for token distribution contracts. |
| `INDEXER_DATABASE_URL` | Yes | PostgreSQL connection URL validated by `loadIndexerConfig()` in `indexer/common`. |
| `INDEXER_DATABASE_HOST`, `PORT`, `USERNAME`, `PASSWORD`, `NAME`, `SSL` | Yes | Discrete PostgreSQL fields matching `INDEXER_DATABASE_URL`. |
| `INDEXER_PORT` | Yes | Positive integer HTTP port for the indexer service (default `4000`). |
| `POLL_INTERVAL_MS` | Yes | Delay in milliseconds between ledger polls (default `5000`). |
| `START_LEDGER` | Optional | Positive integer ledger sequence to begin indexing from. Leave blank to resume from the latest stored cursor. |
| `INDEXER_LOG_LEVEL` | Optional | One of `error`, `warn`, `info` (default), or `debug`. |

> **Note:** `indexer/common/src/config/index.ts` also exposes `RPC_URL` and
> `NETWORK_PASSPHRASE` with Testnet defaults (`https://soroban-testnet.stellar.org`
> and `Test SDF Network ; September 2015`). If you use a custom Testnet RPC
> provider, set both `SOROBAN_RPC_URL` and `RPC_URL` to the same endpoint.

---

## 4. Start Local PostgreSQL for the Backend & Indexer

Start the PostgreSQL container defined in `docker-compose.yml`:

```bash
bun run db:start
```

Create the dedicated `fundable_indexer` database inside the running `fundable_db`
container (skip if you reuse the primary database):

```bash
docker exec -it fundable_db psql -U postgres -c "CREATE DATABASE fundable_indexer;"
```

Run backend migrations so the local database environment is initialized:

```bash
bun run run-migration
```

---

## 5. Verify Testnet Connectivity and Confirm the Indexer Sees Events

### Step A: Confirm Soroban Testnet RPC health and latest ledger

```bash
curl -sS -X POST "${SOROBAN_RPC_URL:-https://soroban-testnet.stellar.org}" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}'
```

Expected response includes `"status": "healthy"`. Now fetch the latest ledger
sequence:

```bash
LATEST_LEDGER=$(curl -sS -X POST "${SOROBAN_RPC_URL:-https://soroban-testnet.stellar.org}" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"getLatestLedger"}' | jq -r '.result.sequence')
echo "Latest Testnet ledger: ${LATEST_LEDGER}"
```

### Step B: Validate your `.env` with the indexer config loader and Soroban client

Run a quick Bun check from the repository root to verify `loadIndexerConfig()`
accepts your `.env` and `createSorobanClient()` can reach Testnet RPC:

```bash
bun --env-file=.env -e '
  import { loadIndexerConfig, createSorobanClient } from "./indexer/common/src/index.ts";

  const cfg = loadIndexerConfig(process.env);
  const client = createSorobanClient(process.env.SOROBAN_RPC_URL);
  const latest = await client.getLatestLedger();

  console.log("Indexer config OK:", { port: cfg.port, pollIntervalMs: cfg.pollIntervalMs, startLedger: cfg.startLedger });
  console.log("Soroban RPC reachable — latest ledger:", latest.sequence);
'
```

### Step C: Query contract events via `getEvents`

Verify the configured Testnet contracts are queryable by fetching recent events
using the same `rpc.Server` client used in `indexer/common` (adjust the lookback
window within the RPC node's retention range, typically the last ~17,000 ledgers
or ~24 hours on public Testnet RPC):

```bash
bun --env-file=.env -e '
  import { createSorobanClient } from "./indexer/common/src/index.ts";

  const contractIds = [
    ...(process.env.STREAMS_CONTRACT_IDS ?? "").split(","),
    ...(process.env.DISTRIBUTIONS_CONTRACT_IDS ?? "").split(","),
  ].map((s) => s.trim()).filter(Boolean);

  if (contractIds.length === 0) {
    throw new Error("Set STREAMS_CONTRACT_IDS or DISTRIBUTIONS_CONTRACT_IDS in .env first.");
  }

  const client = createSorobanClient(process.env.SOROBAN_RPC_URL);
  const { sequence: latestLedger } = await client.getLatestLedger();
  const startLedger = process.env.START_LEDGER
    ? Number(process.env.START_LEDGER)
    : Math.max(1, latestLedger - 5000);

  const response = await client.getEvents({
    startLedger,
    filters: [{ type: "contract", contractIds }],
    limit: 20,
  });

  console.log(`Queried ledgers ${startLedger}..${latestLedger} for ${contractIds.length} contract(s).`);
  console.log(`Events found: ${response.events.length}`);
  for (const ev of response.events.slice(0, 5)) {
    console.log({ ledger: ev.ledger, contractId: ev.contractId, txHash: ev.txHash, id: ev.id });
  }
'
```

If `Events found: 0`, no transactions occurred for those contracts during the
queried ledger window. Trigger a contract call on Testnet with your funded
account (for example using `stellar contract invoke --network testnet --source fundable-dev --id <CONTRACT_ID> -- ...`),
then re-run the snippet above — the new event will appear with its `ledger`,
`contractId`, and `txHash`.

### Step D: Verify indexer persistence and workspace checks

Run the full backend and indexer verification suite before opening a PR:

```bash
bun run type-check && bun run lint && bun run test && bun run indexer:type-check && bun run indexer:lint && bun run indexer:test
```

When running the indexer against your local PostgreSQL instance, you can also
inspect persisted event records directly:

```bash
docker exec -it fundable_db psql -U postgres -d fundable_indexer \
  -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';"
```

---

## Troubleshooting

- **`Invalid indexer configuration: INDEXER_DATABASE_URL is required`** — Make
  sure `.env` defines `INDEXER_DATABASE_URL` (for example
  `postgres://postgres:postgres@localhost:5432/fundable_indexer`) and that you
  pass `--env-file=.env` when invoking standalone Bun scripts.
- **`startLedger must be within ledger range`** — Public Soroban Testnet RPC
  nodes retain only a rolling window of recent ledgers (typically ~24 hours).
  Update `START_LEDGER` to a recent ledger from `getLatestLedger` or leave it
  blank.
- **Friendbot returns `createAccountAlreadyExist`** — The account is already
  funded on Testnet; no further action is needed.
- **Contract not found on Testnet** — Stellar Testnet may have reset since the
  IDs were copied. Check
  [`deployed_contracts.json`](https://github.com/Fundable-Protocol/Fundable-Soroban-Contracts/blob/main/deployed_contracts.json)
  for updated contract addresses.
