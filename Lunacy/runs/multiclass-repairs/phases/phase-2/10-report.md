# Phase 2 / Step 10 report

## Control block

- Status: PASS — actual level-up and subclass selection were exercised at each sample's unlock level for all 14 local classes.
- Scope: one fresh browser context per class; no subclass was preselected in the seed. Each row used `Level +`, the class picker (including `Add new class` for level-1 subclass choices), the live subclass picker, HP selection, save, reload, and level-down/undo.
- Evidence driver: `10-matrix.mjs`; portable package import, repository-relative paths, `BASE_URL` override, and nonzero exit on any failed assertion. Previous `08-matrix.mjs` and `08-ui.mjs` were made portable and retain failing exits.

## Matrix observations

Every row passed saved class/subclass identity, the class feature acquired at the unlock, exact expected HP increase (differing by hit die), hit die, spell-slot/spellcasting or class-resource visibility, reload persistence, undo removal/rollback, undo reload persistence, and browser-error checks.

| Class | Sample subclass | Unlock | HP expected | Varied acquisition check |
|---|---|---:|---:|---|
| Artificer | Alchemist | 3 | 18 | spell slots/cantrips + subclass feature |
| Barbarian | Path of the Ancestral Guardian | 3 | 20 | Rage/resource + subclass feature |
| Bard | College of Creation | 3 | 18 | spell slots + subclass feature |
| Blood Hunter | Order of the Ghostslayer | 3 | 19 | class resource + subclass feature |
| Cleric | Arcana Domain | 1 | 18 | spell slots + first-level subclass feature |
| Druid | Circle of Dreams | 2 | 18 | spell slots + subclass feature |
| Fighter | Arcane Archer | 3 | 19 | class resource + subclass feature |
| Monk | Way of the Ascendant Dragon | 3 | 18 | class resource + subclass feature |
| Paladin | Oath of the Ancients | 3 | 19 | spell slots + subclass feature |
| Ranger | Beast Master Conclave | 3 | 19 | spell slots + subclass feature |
| Rogue | Arcane Trickster | 3 | 18 | subclass spellcasting + feature |
| Sorcerer | Aberrant Mind | 1 | 17 | spell slots + first-level subclass feature |
| Warlock | The Archfey | 1 | 18 | pact slots + first-level subclass feature |
| Wizard | School of Abjuration | 2 | 17 | spell slots + subclass feature |

The separate level-1 rows added a new class through the sheet's `Add new class` flow; level-2/3 rows leveled an existing class. Undo removed the newly added class for the former and removed only the subclass/last level for the latter. No bug was confirmed, so no per-bug repair plan or scope-expansion decision was required.

## Verification

- `node Lunacy/runs/multiclass-repairs/phases/phase-2/10-matrix.mjs` — PASS, 14/14.
- `node Lunacy/runs/multiclass-repairs/phases/phase-2/08-matrix.mjs` — PASS, 14/14; `node .../08-ui.mjs` — PASS, 8/8.
- `npx vitest run --exclude functions/authority.test.ts --maxWorkers=1` — PASS, 466/466.
- `npx vitest run functions/authority.test.ts --maxWorkers=1` — PASS, 41/41.
- `npm run build` — PASS (data build, `tsc -b`, Vite production build; existing `_review` and chunk-size warnings only).
- No commit, push, merge, deployment, or production-code repair was performed.

## Exact limits

This is a deterministic representative subclass sample (the first compiled subclass per class), not an exhaustive pass over all subclass entries. HP uses the level-up dialog's deterministic default plus one manual increment with CON 14; it does not validate random-roll mode, ASI/feat choices at level 4, or every class-specific resource path. Those remain outside Step 10's unlock-level matrix.
