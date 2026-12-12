# Phase 1 / Step 03 report

## Control block

- Status: implementation complete locally; no deployment or source upload.
- Scope: `src/lib/characterStats.ts` and focused regression coverage in `src/lib/characterStats.test.ts`.
- Ownership boundary: no edits to step 01's CharacterPage, LevelUpDialog, or slot helpers.
- Durable behavior: primary class uses its full catalog armor/weapon package; secondary classes use the project's 2014 multiclass packages, including Artificer and Blood Hunter additions.
- Derived unions still include racial, feat, and class/subclass feature grants. Existing manual all-weapons override remains in `computeWeaponBonus`.

## Implementation

- Added `getClassProficiencyGrant()` with explicit secondary packages for all 14 catalog classes and a catalog fallback for unlisted homebrew classes.
- Normalized armor notes and weapon category/singular/plural spellings (`All simple weapons`, `Daggers`, and `Crossbow, light`) before matching attack proficiency.
- Proficiency derivation follows `character.classes[]` order, so removing a class removes its derived grants without mutating stored character state.

## Verification

- `npm exec vitest run src/lib/characterStats.test.ts` — PASS, 113 tests.
- `npm run build` — PASS; data pipeline, `tsc -b`, and Vite production build completed. Existing warnings: two `_review` notes and the Vite large-chunk advisory.
- `git diff --check` — PASS.

## Coverage

Focused tests cover every catalog class's secondary package, full primary packages, Wizard/Fighter in both orders, Cleric domain and Hexblade feature grants, class removal, category/singular/plural weapon matching, racial/feat/feature preservation through the existing derivation path, and legacy single-class fallback.
