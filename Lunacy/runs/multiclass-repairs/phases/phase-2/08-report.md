# Phase 2 / Step 08 report

## Control block

- Status: PASS — integrated matrix and representative current-sheet flows completed.
- Scope: one subclass sample per catalog class; SQLite import/save/reload/remove; HP/hit dice; multiclass add/remove; caster-source selection; legacy/derived rollback checks.
- No production source was edited by this step. No bug was confirmed, so no scoped repair plan was opened. No commit/push performed.

## 14-class / subclass matrix

`node Lunacy/runs/multiclass-repairs/phases/phase-2/08-matrix.mjs` — PASS, 14/14. Each row imported through the real Data UI (SQLite insert), rendered class + sampled subclass + hit die, reloaded with the same identity, removed the class through the sheet level-down form, and reloaded with no class remaining.

| Class | Sampled subclass | Die | Result |
|---|---|---|---|
| Artificer | Alchemist | d8 | add/reload/remove PASS |
| Barbarian | Path of the Ancestral Guardian | d12 | add/reload/remove PASS |
| Bard | College of Creation | d8 | add/reload/remove PASS |
| Blood Hunter | Order of the Ghostslayer | d10 | add/reload/remove PASS |
| Cleric | Arcana Domain | d8 | add/reload/remove PASS |
| Druid | Circle of Dreams | d8 | add/reload/remove PASS |
| Fighter | Arcane Archer | d10 | add/reload/remove PASS |
| Monk | Way of the Ascendant Dragon | d8 | add/reload/remove PASS |
| Paladin | Oath of the Ancients | d10 | add/reload/remove PASS |
| Ranger | Beast Master Conclave | d10 | add/reload/remove PASS |
| Rogue | Arcane Trickster | d8 | add/reload/remove PASS |
| Sorcerer | Aberrant Mind | d6 | add/reload/remove PASS |
| Warlock | The Archfey | d8 | add/reload/remove PASS |
| Wizard | School of Abjuration | d6 | add/reload/remove PASS |

## Current-sheet UI and state checks

`node Lunacy/runs/multiclass-repairs/phases/phase-2/08-ui.mjs` — PASS, 8/8: Fighter 1 → Wizard 1 via actual level-up/add-class form saved without the historical warning; second class survived reload; Wizard removal left Fighter and survived reload; Wizard/Cleric rendered both caster sources and source selection survived reload; Fighter HP +1 and d10 hit die survived reload.

Focused Vitest: `npx vitest run ... --maxWorkers=1` over level gains/setup/stats/spellcasting/repository/sheet — PASS, 6 files / 160 tests. Targeted provenance/ASI/feat/grants/manual/legacy/source rollback selection — PASS, 20 tests (3 files; 119 skipped by filter).

## Terminal verification and limits

- `npx vitest run --exclude functions/authority.test.ts --maxWorkers=1`: 32 files / 466 tests PASS.
- `npx vitest run functions/authority.test.ts --maxWorkers=1`: 1 file / 41 tests PASS with loopback permission. The default parallel `npm test` also reached 466 passing tests but exited on one Vitest worker-fork error; split execution is the stable full-suite result (507/507).
- `npm run build`: PASS — data 903 entries, 1,156 equipment items; `tsc -b`; Vite/PWA build. Existing `_review`, stale Browserslist, and large-chunk warnings only.
- Limits: first subclass only (14 of 122), seeded subclass persistence rather than every subclass-selection dialog, representative rather than exhaustive UI for ASI/feat/grant editing, and no deployment/network verification. Unit coverage confirms source rollback and legacy level-gain preservation; no new defect was observed.
