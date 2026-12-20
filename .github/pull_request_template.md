## Summary

Describe what changed and why.

## Area

- [ ] Backend API (`src/`)
- [ ] Indexer common infrastructure (`indexer/common/`)
- [ ] Streams indexer (`indexer/streams/`)
- [ ] Distributions indexer (`indexer/distributions/`)
- [ ] Tooling, docs, CI, or Docker

## Scope

- [ ] This PR addresses one scoped issue or task
- [ ] Unrelated formatting, generated files, and follow-up work were left out
- [ ] Backend and indexer package boundaries were respected

## Stellar Wave Checklist

Only fill this in for issues labelled `Stellar Wave` (see
[CONTRIBUTING.md](../CONTRIBUTING.md#contributing-during-a-stellar-wave)):

- [ ] The issue is assigned to me in GitHub (application accepted in the Drips Wave app)
- [ ] This PR resolves exactly one issue, linked with `Closes #N` below
- [ ] The branch is rebased on the latest `dev`
- [ ] The full Bun verification set below passed locally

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

Closes #

