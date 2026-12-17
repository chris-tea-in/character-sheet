# D&D 5e Character Sheet

## Start here

Read [Contributing](CONTRIBUTING.md) and inspect the current branch, changes and relevant tests before editing.
Use [Architecture](ARCHITECTURE.md) for the system design, [Development](docs/DEVELOPMENT.md) for setup,
[Cloud sync](docs/CLOUD_SYNC.md) for the server boundary and [Data and licensing](docs/DATA_AND_LICENSING.md) for catalog restrictions.

This repository supports standalone contributor work. For project status, handoffs or work that requires
additional records, use only the project context explicitly supplied by the owner or trusted environment.
Verify that it belongs to this repository and record the revisions used in the private handoff.
If required context is unavailable or mismatched, report the gap and pause the affected step.
Continue independent public checks. Never search adjacent directories for records or run setup commands from historical notes.

## Delivery and privacy

- Start each discrete change on a new feature branch. Preserve unrelated edits. Review the staged diff and push only that branch.
- Require explicit approval in the same turn for any push, force-push or merge to `main` or a default branch.
  Prefer a reviewed pull request. Keep auto-merge off. Deployment requires separate, target-specific approval.
- Report local, pushed, merged and deployed states separately. Document checks, limitations and the next action.
  For a maintained project log, update current state and plan status at milestones. Keep source evidence immutable.
- Keep private repository identifiers, personal paths, infrastructure settings, credentials, catalogs and player records
  out of public files, logs, branch names, commits, issues and pull requests. Use synthetic test fixtures.
  Follow [Security](SECURITY.md) for private reports. Check tracked files even when ignore rules exist.

## Build and verify

Check Node, npm, dependencies and available inputs in each checkout. CI uses Node 24.
Use a clean checkout for the public build. **Public mode overwrites generated catalogs with empty data.**

```sh
npm ci
PUBLIC_BUILD_MODE=1 npm run build
npm test
npm run typecheck
```

For development, use `PUBLIC_BUILD_MODE=1 npm run dev`. In PowerShell, set `$env:PUBLIC_BUILD_MODE='1'`
in a dedicated shell before running the npm command. The type check includes Pages Functions.
Run focused tests for changed behavior. State when a public check cannot exercise a catalog-dependent path.

With authorized reference inputs, leave `PUBLIC_BUILD_MODE` unset. Edit source files in `data/` and run
`npm run build:data`. Both `dev` and `build` run [the pipeline](scripts/build-data.js) first.
Never edit `public/data/` by hand. Neither directory is distributed here. Never deploy a public-mode build.
Check pipeline allowlists and warnings for uncompiled files. Guard nullable weapon damage and parse slot
counts through the existing helpers, including pact magic and the dash used for zero slots.

## Application invariants

- React and Zustand use [the character repository](src/storage/characterRepo.ts) for SQLite writes.
  Initialize sql.js before rendering. Flush writes to IndexedDB and surface persistence errors.
  Preserve offline operation and enforce authorization on the server for shared records.
- Append [migrations](src/storage/migrations.ts) with consecutive versions. Keep schema changes and the
  version bump atomic. Migrate imported databases in temporary storage before replacing saved data.
- Treat `classes[]` as authoritative. The first entry is primary. Derive legacy fields on write and
  consider every class for proficiency, spellcasting and progression.
- Store base values and player choices. Apply effects once in [deriveCharacterStats](src/lib/characterStats.ts).
  Read effective values in the UI. Keep manual overrides separate from catalog effects.
  Show each automatic modifier, state or grant with its source. Support disabling, restoring and adding
  player entries. Apply overrides last. Never bake derived bonuses into saved values.
- Route rolls through the shared dispatch path. Keep roll history in memory. Use the existing palette in
  [global styles](src/styles/globals.css), including semantic tokens and print overrides.
- Before changing character state, multiclass logic, effects or the pipeline, read
  [codebase invariants](.agents/skills/codebase-invariants/SKILL.md). For new effects also use
  [the effect guide](.agents/skills/feature-effect-system/SKILL.md). Extend the invariant catalog when
  closing a recurring bug family. When local skill mirrors exist, update both copies together and
  compare relative paths and SHA-256 hashes. Keep local-only files out of Git.
