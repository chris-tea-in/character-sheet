# Phase 1 / Step 01 - Spell-slot usage reconciliation

## Result

PASS for the assigned implementation. Level-up no longer clears `spellSlotsUsed`.
CharacterPage now reconciles usage for level-up, level-down, class add/remove, and
class replacement transitions using the same effective pool model as the sheet.

## Implementation

- Added `getSpellSlotProfile()` and `reconcileSpellSlotUsage()` to
  `src/lib/spellcasting.ts`.
- Usage follows `(pool kind, cast level)`, moving pact counters between pure-pact
  level keys and mixed-profile `PACT_SLOT_KEY`.
- A private `__poolHistory` object is retained inside the existing usage JSON for
  temporarily absent/re-tiered pools. This is backward-compatible with existing
  records, survives SQLite/cloud JSON round trips, and is cleared by resource
  recovery.
- Removed the LevelUpDialog slot reset and wired reconciliation through
  `src/pages/CharacterPage.tsx`; the sheet-derived profile uses the shared helper.
- Added focused regression coverage for standard capacity decrease/undo, pure-to-
  mixed pact transitions with same-level key collisions, pact tier changes, and
  recovery of hidden history.

## Verification

- `npx tsc -b --pretty false` - PASS.
- `npx vitest run src/lib/spellcasting.test.ts src/lib/resourceRecovery.test.ts` -
  PASS, 17/17.
- `npm run build` - PASS; data pipeline built 903 entries + 1,156 equipment items.
- `npx vitest run` - 32 files passed, 443 tests passed, 41 skipped. One pre-existing
  environment failure remains in `functions/authority.test.ts`: workerd cannot open
  its SQLite database (`SQLITE_CANTOPEN`, test setup line 62); 41 tests in that suite
  were skipped. This is unrelated to the changed spellcasting/resource paths.

No source upload, deployment, commit, or merge was performed.
