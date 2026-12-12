# Phase 2 / Step 05 report

## Control block

- Status: PASS for configured casting-subclass resolver and integration; local only.
- Scope: shared spellcasting resolver, subclass catalog fields, maintained caster-rule callers, and focused regression tests.
- Ownership boundary: spell provenance, source persistence/roll selection, and per-caster sheet picker UX remain for steps 06/07.
- No source upload, deployment, commit, or merge was performed.

## Durable implementation

- Added typed `SubclassData.spellcasting` metadata and populated Eldritch Knight, Arcane Trickster, and Profane Soul catalog records. Fields are `kind`, `unlockLevel`, `spellListClass`, optional `ability`, slot rows, known rows, cantrip rows, and optional multiclass contribution (`third`/`half`/`full`).
- `parseClassSlots()` and `getSpellcastingInfo()` accept the selected subclass; below unlock they return no subclass casting, and at/above unlock return the subclass's own standard or pact profile, list source, ability, and progression.
- `getSpellSlotProfile(classes, classData, subclassData)` now combines subclass standard casters using shared multiclass slots, adds Eldritch Knight/Arcane Trickster as `floor(level / 3)`, and keeps Profane Soul pact slots separate. `getSpellcastingInfoForClassEntry()` is the per-entry adapter for later source/picker work.
- Level-up delta math accepts old/new subclass records, so subclass unlocks grant the full first allowance and later levels grant table deltas. Creation, validation, level-up, sheet, combat, and slot-reconciliation callers pass subclass context where maintained.

## Resolver handoff contract for steps 06/07

- Own caster: call `getSpellcastingInfoForClassEntry(entry, setupData.classes, setupData.subclasses)`; use `casterKind`, `spellsKnown`, `cantripsKnown`, `spellListClass`, and `profile` for that class's access/limits.
- Shared casting: call `getSpellSlotProfile(character.classes, setupData.classes, setupData.subclasses)`, then `getSpellSlotPools(profile)`; do not use shared slots to decide a class's learned spell list.
- A subclass source is keyed as `${entry.classSlug}:${entry.subclassSlug}`. Pass the same subclass record to old/new `parseClassSlots`/`getSpellcastingInfo` and `getSpellsKnownIncrease` during level changes.
- `castingAbility` is catalog text; Profane Soul's `Hemocraft` intentionally requires the step-06 ability/provenance policy (higher INT/WIS) and is not silently coerced here.
- `spellListClass` is the access source (`wizard` for EK/AT, `warlock` for Profane Soul). Provenance and selected-source persistence are intentionally not implemented in this step.

## Maintained caller inventory

- Creation: `SetupScreen3`, `CreateCharacterPage` validation, and `draftToNewCharacter`.
- Level-up: `LevelUpDialog` and `buildLevelUpSpells`.
- Sheet/combat: `useDerivedSheet`, `CharacterPage` slot reconciliation, `SpellBlock`, and `CombatTab`.
- Downstream slot UI remains shared through `SpellSlotTracker`; no duplicate slot resolver was introduced.

## Verification

- `npm run build` - PASS; data pipeline, `tsc -b`, and Vite production build completed (903 entries, 1,156 equipment items).
- `npx vitest run src/lib/spellcasting.test.ts src/lib/levelUpSpells.test.ts src/lib/characterSetup.test.ts` - PASS, 29/29.
- `npm test` - 455 passed, 41 skipped; one unrelated `functions/authority.test.ts` suite remains environment-red (`SQLITE_CANTOPEN`, unable to open database file).
- `git diff --check` - PASS on the final reported tree; no whitespace errors were introduced.
