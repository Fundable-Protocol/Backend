## Summary

This PR adds fee configuration management endpoints to the v1 API, enabling admins to upsert and query per-chain/network fee schedules. The implementation follows existing codebase patterns (campaign/distribution modules) and uses decimal.js for precise decimal arithmetic without floating-point rounding errors. New routes, controller, service, and validation files were created to expose public GET /api/v1/fee-configs (filterable) and admin POST/PATCH/DELETE routes, all mounted under /api/v1/fee-configs.

## Area

- [x] Backend API (`src/`)

## Scope

- [x] This PR addresses one scoped issue or task
- [x] Unrelated formatting, generated files, and follow-up work were left out
- [x] Backend and indexer package boundaries were respected

## Verification

- [ ] `bun run type-check`
- [ ] `bun run test`
- [ ] `bun run lint`
- [ ] `bun run indexer:type-check` if indexer files changed
- [ ] `bun run indexer:test` if indexer files changed
- [ ] `bun run indexer:lint` if indexer files changed

## Indexer Safety

- [ ] Event processing changes are idempotent or do not affect event processing
- [ ] Cursor changes advance only after successful processing
- [ ] Event names and payload shapes were confirmed from contracts, if relevant
- [ ] Backfill and replay behavior was considered, if relevant

## Notes

Closes #fee-config-management