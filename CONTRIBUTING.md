# Contributing

Thank you for contributing to the Fundable Backend repository. The existing API
lives in `src/`, and the Soroban indexer workspace lives in `indexer/`.

## Workflow

External contributors should fork the repository first, then clone from their
own fork:

```bash
git clone git@github.com:<your-username>/Backend.git
cd Backend
git remote add upstream git@github.com:Fundable-Protocol/Backend.git
```

Create a feature branch from the latest upstream `dev` for every issue:

```bash
git checkout dev
git pull upstream dev
git checkout -b feat/short-issue-name
```

Keep pull requests small and tied to one issue. If an issue starts to require
unrelated database, indexer, API, or deployment changes, split the work before
opening the PR.

## Contributing during a Stellar Wave

Fundable-Protocol/Backend issues labelled `Stellar Wave` are part of the Drips
Wave program. They follow the same workflow above, plus the rules below.

### 1. Apply in the Drips Wave app, then wait for assignment

Applications are submitted in the Drips Wave app, not in the issue thread. The
Drips bot posts an application comment on the issue after you apply, so a comment
on its own does not reserve the issue.

1. Find the issue in the Drips Wave app and click **Apply**.
2. Wait until a maintainer assigns the issue to you (GitHub assignee plus a
   Drips "application accepted" comment). The comment states the due date.
3. Start work only after the assignment lands. Working before assignment risks
   duplicate work and is not eligible for points.

If the issue is already assigned to someone else, pick another `Stellar Wave`
issue instead of opening a competing PR.

### 2. One issue per pull request

- One issue, one branch, one PR. Never bundle several issues into a single PR
  ("Fix: 3 issues (#111, #121, #123)" is not acceptable here), and do not fold
  drive-by refactors or formatting churn into a scoped fix.
- Branch from the latest `dev`, not from an old local checkout:

```bash
git checkout dev
git pull upstream dev
git checkout -b fix/short-issue-name
```

- Keep the PR rebased on `dev` while review is in progress. If `dev` moved,
  rebase (`git fetch upstream && git rebase upstream/dev`) rather than merging
  `dev` back into your branch, and force-push your own branch.
- If the assigned issue turns out to be several pieces of work, land the scoped
  part first and open a separate issue for the rest. Do not widen the PR.

### 3. Link the PR to the issue

Put an explicit closing keyword in the PR body so the issue closes and point
attribution is tracked:

```text
Closes #204
```

Use `Closes #N` for exactly one issue. Avoid "related to #N" only wording when
the PR fully resolves the issue.

### 4. Verify before you open the PR

Run the full verification set from the repository root and paste the result in
the PR body:

```bash
bun run type-check && bun run lint && bun run test \
  && bun run indexer:type-check && bun run indexer:lint && bun run indexer:test
```

Only Bun is supported (see [Runtime and Dependencies](#runtime-and-dependencies)).
PRs that add `package-lock.json`, `yarn.lock`, or `pnpm-lock.yaml` fail CI.

### 5. Points are awarded after review

Drips points are credited when a maintainer marks the issue as completed, not
when the PR is opened. Keep the PR mergeable and respond to review within the
due date printed on the issue.

## Package Boundaries

- `src/`: existing Express backend API.
- `indexer/common`: shared indexer infrastructure, configuration, database, RPC,
  and utility code.
- `indexer/streams`: payment stream domain schema and event handling.
- `indexer/distributions`: distribution domain schema and event handling.
- `indexer/api`: future Apollo GraphQL API package, if added by a scoped issue.

Do not add shared behavior to a domain package if another package will need it.
Do not add a new package without a clear issue and maintainer agreement.

## Runtime and Dependencies

Use Bun for package management and scripts. Do not use npm, yarn, or pnpm in this
repository.

Allowed commands:

```bash
bun install
bun run type-check
bun run test
bun run lint
bun run indexer:type-check
bun run indexer:test
bun run indexer:lint
```

Do not commit lockfiles from other package managers, including:

- `package-lock.json`
- `yarn.lock`
- `pnpm-lock.yaml`

Dependency changes must be intentional, reviewed, and committed with the
corresponding `bun.lock` update.

## Indexer Rules

Indexer code must be replay-safe:

- Store enough event metadata to prevent duplicate writes.
- Treat ledger number, transaction hash, contract ID, and event index as core
  event identity data.
- Update cursors only after successful processing.
- Do not assume event names or payload shapes until they are confirmed from the
  contracts.
- Backfill and replay paths must be idempotent.

## Pull Requests

Every PR should include:

- Linked issue
- What changed
- Why it changed
- How it was tested
- Known follow-up work

Use the root `.github` templates. Do not include unrelated formatting,
generated files, or changes from another issue.

Note: A GitHub Actions CI workflow automatically runs verification checks (type-check, lint, test) on all Pull Requests and pushes to `dev`/`main`. PRs containing `npm`, `yarn`, or `pnpm` lockfiles will automatically fail. Please ensure you only use Bun.

