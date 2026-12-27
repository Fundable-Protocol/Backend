# Distribution CSV export (#169)

`GET /api/v1/distributions/:id/export.csv` requires a valid bearer JWT and the
distribution owner's wallet claim or an admin role. An authenticated non-owner
gets 403, a missing distribution gets 404, and an incomplete recipient roster
gets 409 (rather than a misleading empty or partial financial record). The
legacy distribution PATCH endpoint is also owner/admin protected because
otherwise changing its owner would bypass the new export's access checks.
Non-admins cannot transfer ownership through PATCH.

The download contains `address,amount,status,tx_hash,explorer_url`. Amount is
the allocation in display units, formatted from exact integer atomic units
using the distribution's token decimals. Unclaimed rows have empty claim
transaction fields. Known explorer networks use fixed HTTPS destinations;
unknown networks have an empty explorer URL. Every cell is quoted and
formula-like prefixes are neutralized.

## Persistence and integration dependency

The existing API Distribution model contains only totals and arbitrary metadata.
The indexer currently persists claim events and batch totals, not a full
recipient roster or a verified mapping from its on-chain batch ID to an API
distribution UUID. This PR introduces the normalized distribution_recipient
storage contract, but **does not invent historical recipient or claim data**.

The related recipient import work (#168) should populate the roster atomically
using the validated address and exact base-unit allocation. A trusted
claim-reconciliation writer must resolve the on-chain batch to the API
distribution ID and update status/tx_hash from verified claims. No client
supplied metadata is considered authoritative claim evidence. The default
unclaimed status is appropriate only for a known unclaimed allocation; a
historical import must reconcile claims before exposing its roster.

Before release, maintainers must agree on this storage contract, run the
migration and wire those producers. The export is usable for populated,
reconciled rosters; without producers, existing records correctly return 409.
The primary key supports a bounded keyset cursor (256 rows per fetch), with a
repeatable-read transaction to keep authorization, counts and rows consistent.
Node's pipeline provides backpressure and the transaction is released on
completion, failure or disconnect. No indexer code or dependencies are changed.

## Verification

Run all six commands in #169 after installing with Bun. Use a database-backed
integration test in addition to the mocked cursor tests before production rollout.
