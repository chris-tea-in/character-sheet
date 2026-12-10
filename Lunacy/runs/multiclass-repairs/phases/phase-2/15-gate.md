# Step 15 gate repair — legacy/manual preservation boundary

Status: PASS locally; no commit or push.

## Root cause and repair

The first Step 15 implementation routed reviewed legacy/manual removals through
the normal level-down cleanup. That path inferred hit-dice clamps/deletes,
feature-choice/resource reconciliation, saving-throw replacement, slot usage
reconciliation, and `save()` spell-source cleanup even when the history did not
prove those values belonged to the removed level.

`CharacterPage.handleClassLevelDrop` now returns early for an explicit reviewed
decision (`reviewed !== undefined`). It writes only `undoLevelGains` output for
the values explicitly selected plus the updated class structure, using direct
`update()` so spell provenance and unrelated stored fields remain untouched.
Complete records retain the previous cleanup/reconciliation path and timing.

## Red/green evidence

- Added the real export regression to `15-ui.mjs` first and ran it against the
  prior implementation: primary legacy removal failed HP/spell preservation and
  the choices/saves/counters/slot comparison, while class structure changed.
- After the early-path repair, the same driver passed **14/14** checks: fallback,
  cancel, manual selections, export/reload, subclass retention, final-class
  identity removal, complete-history rollback, and primary legacy before/after
  export preservation.

## Terminal verification

- `npx tsc --noEmit` — PASS.
- `npm exec vitest run src/lib/levelGains.identity.test.ts src/lib/levelGains.test.ts --maxWorkers=1` — PASS, 2 files / 7 tests.
- `npm test -- --maxWorkers=1` — 34 files and 479 tests passed; 41 authority
  tests skipped because the Miniflare suite failed before assertions with
  `SQLITE_CANTOPEN` opening its sandbox SQLite database.
- `npm run build` — PASS (data pipeline, TypeScript, Vite/PWA); existing
  `_review` and large-chunk warnings remain.
- `$env:PLAYWRIGHT_BROWSERS_PATH='C:\\Users\\buyp1\\AppData\\Local\\ms-playwright';
  $env:START_DEV_SERVER='1'; $env:DEV_PORT='5211'; node
  Lunacy/runs/multiclass-repairs/phases/phase-2/15-ui.mjs` — PASS, 14/14.

Unrelated dirty `package-lock.json`, `debug.log`, and the pre-existing phase
STEPS change were preserved.
