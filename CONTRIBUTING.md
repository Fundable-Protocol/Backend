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

If you are participating in a Stellar Wave, apply for an issue through the
Drips Wave app and wait until a repository maintainer accepts your application
and assigns the issue before starting implementation. An application or an
open issue alone does not reserve the work.

Submit exactly one pull request per assigned issue. Do not combine multiple
issues into one PR, even when the changes are related. In the PR description,
link the assigned issue using GitHub's closing keyword, for example:

```text
Closes #123
```

Open the PR against the repository's `dev` branch. Keep your feature branch
rebased on the latest upstream `dev` before requesting review, resolve
conflicts on your branch, and do not merge your own PR unless a maintainer
explicitly asks you to do so. Include a concise summary and the verification
commands you ran. If work expands beyond the assigned issue, discuss the scope
with a maintainer and submit separate PRs.

## Package Boundaries

- `src/`: existing Express backend API.
- `indexer/common`: shared indexer infrastructure, configuration, database, RPC,
  and utility code.
- `indexer/streams`: payment stream domain schema and event handling.
- `indexer/distributions`: token distribution domain schema and event handling.
- `indexer/api`: future Apollo GraphQL API package, if added by a scoped issue.

Do not add shared behavior to a domain package if another package will need it.
Do not add a new package without a clear issue and maintainer agreement.

## Runtime and Dependencies

Use Bun for package management and scripts. Do not use npm, yarn, or pnpm in this
repository.

Allowed commands:

```bash
bun install --frozen-lockfile
bun run type-check
bun run test
bun run lint
bun run indexer:type-check
bun run indexer:test
bun run indexer:lint
```

CI installs dependencies with `bun install --frozen-lockfile`. This verifies
that the committed `bun.lock` already matches the package manifests; CI will
fail rather than silently rewriting a stale lockfile. Whenever a dependency or
workspace manifest changes, run `bun install` locally and commit the resulting
`bun.lock` update with the manifest change.

Do not commit lockfiles from other package managers, including:

- `package-lock.json`
- `yarn.lock`
- `pnpm-lock.yaml`

Dependency changes must be intentional, reviewed, and committed with the
corresponding `bun.lock` update.

## Local Setup (Cross-Platform)

The repository uses a standard `Makefile` (capital `M`, lowercase `f`). On
case-sensitive filesystems such as Linux and macOS, `make` looks for `Makefile`
or `makefile` exactly, so always run targets from the repository root:

```bash
make setup
make db
make migrate
```

### Windows

`make` is not installed by default on Windows. Pick one of these options:

- **WSL** (recommended): install WSL 2 and run the Linux commands above inside
  the WSL shell.
- **Git Bash**: install `make` via Chocolatey (`choco install make`) and run the
  targets from Git Bash.
- **Chocolatey / MSYS2**: install `make` with `choco install make` or
  `pacman -S make` in MSYS2, then run `make` from that shell.

If you prefer not to install `make`, every target has an equivalent Bun script:

```bash
bun run setup
bun run db:start
bun run db:stop
bun run db:reset
bun run migration:run
bun run migration:revert
bun run migration:generate
```

### macOS and Linux

`make` is available out of the box on most macOS and Linux systems (on macOS,
install Xcode Command Line Tools with `xcode-select --install` if `make` is
missing). Use the `Makefile` targets or the equivalent `bun run` scripts above.

### Verification

Before opening a PR, run the Bun-only verification commands on every platform:

```bash
bun run type-check && bun run lint && bun run test && bun run indexer:type-check && bun run indexer:lint && bun run indexer:test
```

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
Note: GitHub Actions runs type-check, lint, and test verification on pull
requests and pushes to `dev`/`main`. PRs containing npm, yarn, or pnpm
lockfiles automatically fail. Use Bun exclusively.
