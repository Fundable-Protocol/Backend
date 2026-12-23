# Load tests (k6)

Baseline and regression load scenarios for the Fundable API.

## Requirements

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) (`brew install k6`, `apt install k6`, or the Docker image `grafana/k6`)
- a running API (`bun run dev` or a deployed environment)

## Scenarios

| script | endpoint | notes |
| --- | --- | --- |
| `k6/health.js` | `GET /` | liveness probe. The API has no dedicated `/health` route yet, so the root handler is used. |
| `k6/campaign-donations.js` | `GET /api/v1/campaigns/:campaignId/donations` | needs `CAMPAIGN_ID`. |
| `k6/campaign-list.js` | `GET /api/v1/campaigns` | **not implemented on `dev` yet**: the route 404s until the campaign list endpoint lands. Override with `CAMPAIGN_LIST_PATH` once it exists. |

## Run

```bash
# health + campaign donations
BASE_URL=http://localhost:3000 CAMPAIGN_ID=<campaign-id> ./load/run.sh

# same thing through npm/bun
BASE_URL=http://localhost:3000 CAMPAIGN_ID=<campaign-id> bun run load:run

# single scenario
CAMPAIGN_ID=<campaign-id> k6 run load/k6/campaign-donations.js

# every scenario, including the campaign list placeholder
BASE_URL=... CAMPAIGN_ID=... ./load/run.sh all
```

## Configuration

All knobs are environment variables (see `k6/config.js`):

| variable | default | meaning |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:3000` | API origin |
| `CAMPAIGN_ID` | none | campaign id for the donations scenario |
| `CAMPAIGN_LIST_PATH` | `/api/v1/campaigns` | path used by the campaign list scenario |
| `PAGE_SIZE` | `20` | page size for list endpoints |
| `VUS` | `10` | peak virtual users |
| `RAMP_SECONDS` | `30` | ramp up and ramp down duration |
| `HOLD_SECONDS` | `60` | steady state duration |
| `P95_MS` | `800` | p95 latency budget |
| `MAX_ERROR_RATE` | `0.01` | failed request budget |

## Results

Every run prints a one line summary per scenario, for example:

```
[health] GET / requests=1841 p95=42.7ms error_rate=0.00%
```

and k6 exits non-zero when `http_req_duration` p95 or `http_req_failed` break the thresholds. Set `--summary-export=results.json` on `k6 run` if you need machine readable output in CI.

## Baseline usage

Run against the environment before and after an optimisation and compare the printed `p95` and `error_rate`. Treat a p95 regression above the budget, or any error-rate regression, as a failure.
