# Phase 2 / Step 15 — legacy level-removal fallback

Status: PASS locally; no commit or push.

## Repair

- Added `isCompleteLevelGains`, keyed to every field emitted by
  `captureLevelGains`; property presence is used so an explicit `hp: 0` is
  valid, while empty/partial/`needsReview` history is not automatic.
- Incomplete or ambiguous history now offers a primary **Remove level only**
  action. The optional manual form starts with no removals selected and emits
  only the values explicitly entered/checked by the player.
- Automatic undo remains available only for complete records. Legacy/partial
  class entries retain their subclass while the class remains; the class and
  legacy identity are removed only at its final level.

## Verification

- `npm exec vitest run src/lib/levelGains.identity.test.ts --maxWorkers=1` —
  initial RED observed for the missing completeness predicate; final PASS,
  6 tests.
- `npm exec vitest run src/lib/levelGains.identity.test.ts src/lib/levelGains.test.ts --maxWorkers=1` — PASS, 2 files / 7 tests.
- `npm test -- --maxWorkers=1` — 34 files PASS, 479 tests passed, 41 skipped;
  the authority suite failed before assertions because Miniflare could not
  open its SQLite database in this sandbox (`SQLITE_CANTOPEN`).
- `npm run build` — PASS (data pipeline, TypeScript, Vite/PWA); existing data
  `_review` and large-chunk warnings remain.
- `$env:PLAYWRIGHT_BROWSERS_PATH='C:\\Users\\buyp1\\AppData\\Local\\ms-playwright';
  $env:START_DEV_SERVER='1'; $env:DEV_PORT='5208'; node
  Lunacy/runs/multiclass-repairs/phases/phase-2/15-ui.mjs` — PASS, 13/13
  browser checks: cancel, level-only HP/spell preservation, export/reload,
  explicit manual spell removal, legacy subclass retention, final class
  identity removal, complete-history HP/spell rollback and reload.

## Constraints

- `project_preflight.py` was attempted, but the managed Windows Python shim
  (`WindowsApps/python.exe`) was unavailable; Node/Vitest/build/runtime checks
  above ran successfully with the existing checkout.
- Preserved unrelated dirty `package-lock.json`, `debug.log`, and the existing
  phase STEPS change. No migration or data-source change was required.
