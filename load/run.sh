#!/usr/bin/env bash
#
# Runs the k6 scenarios against an already deployed API.
#
#   ./load/run.sh              # health + campaign donations
#   ./load/run.sh all          # every scenario (needs CAMPAIGN_LIST_PATH to exist)
#   BASE_URL=... CAMPAIGN_ID=... ./load/run.sh
#
# `all` also runs campaign-list, which targets `GET /api/v1/campaigns`; that
# route does not exist yet, so it is opt-in instead of failing the default run.
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:3000}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-default}"

export BASE_URL

run() {
  echo "==> $1"
  k6 run "$SCRIPT_DIR/k6/$1"
}

run health.js

if [[ -n "${CAMPAIGN_ID:-}" ]]; then
  run campaign-donations.js
else
  echo "==> skipping campaign-donations.js (set CAMPAIGN_ID to include it)"
fi

if [[ "$MODE" == "all" ]]; then
  run campaign-list.js
fi
