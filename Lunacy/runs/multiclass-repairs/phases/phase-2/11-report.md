# Phase 2 / Step 11 report

## Control block

- Status: FAIL — four source/ownership defects confirmed by code inspection.
- Scope: duplicate grants, level-down ownership, picker limits/source selection, and Combat.
- Read-only review; no product/test-driver edits, commit, push, or merge.
- Gate: HOLD until the repair plans below are implemented and exercised.

## Findings and separate repair plans

### 11-A — One spell slug cannot carry two class grants (confirmed)

- `src/storage/migrations.ts:49-54` makes `(character_id, spell_slug)` the only key; `characterRepo.ts:147-175` inserts no grant/instance identity.
- `CharacterSpell.source` is singular (`src/types/character.ts:41-66`); `LevelUpDialog.tsx:190-204`, `levelUpSpells.ts:17-25`, and `SpellBlock.tsx:419-455` suppress a second acquisition by slug.
- Edit/draft paths also collapse by slug (`CreateCharacterPage.tsx:576-587`, `characterSetup.ts:930-940`), and source updates match every row with that slug (`SpellBlock.tsx:517-524`, `CombatTab.tsx:323-329`).
- Effect: Wizard/Cleric (or any two eligible classes) cannot persist both grants; a surviving source cannot be distinguished after an undo/import.

**Repair plan:** add a stable spell-instance/grant identity (or a normalized grants table) and migrate the SQL key; make creation, level-up, picker, edit/import/export, source updates, limits, and Combat queue IDs source/instance-aware. Permit the same slug once per distinct source while still rejecting a duplicate from the same source.

### 11-B — Level undo removes by slug, not by granting class (confirmed; latent behind 11-A)

- `src/lib/levelGains.ts:7-23` captures only `s.slug`; `:26-40` removes every character spell whose slug appears in the gain list.
- `CharacterPage.tsx:1016-1088` calls that undo before `reconcileSpellSources`; `LevelGainsReview.tsx:13-41` also presents only slug checkboxes, so a reviewer cannot choose one source-specific grant.
- Effect: once two grants are representable, undoing one class level deletes the other class’s copy too; current slug-only storage hides the failure rather than solving ownership.

**Repair plan:** record grant/instance IDs and source in `LevelGains`; undo only the exact recorded instances. For old slug-only histories, show an explicit source/instance review and retain rows still backed by another active source or marked manual.

### 11-C — Combat uses the primary caster for all spell eligibility (confirmed)

- `CharacterPage.tsx:1271-1282` passes only the primary `classRecord`, level, and subclass to `CombatTab`; it passes no class-entry/catalog context.
- `CombatTab.tsx:247-272` derives one `rawCasterKind` and filters every spell by that primary kind. Thus Wizard 5/Bard 1 hides Bard known leveled spells when `prepared` is false; Bard 5/Wizard 1 exposes unprepared Wizard spellbook rows.
- Per-source attack/DC is only applied after that filter (`CombatTab.tsx:285-320`); source selectors and writes remain slug-wide (`:471-510`, `:323-329`). SpellBlock’s header also displays default `derived.spellAttackBonus` (`SpellBlock.tsx:406, 635-656`) instead of the selected source.

**Repair plan:** pass the full class/subclass catalog to Combat and reuse the source resolver per row: known/pact rows always qualify, prepared rows require that source’s prepared state, and ambiguous rows require assignment. Use selected-source stats in every roll/header and stable instance IDs in queue/commit paths.

### 11-D — Unassigned/manual/legacy rows corrupt per-caster limits (confirmed)

- `SpellBlock.tsx:575-601` includes every source-less row in each selected caster’s counts, while `sourceStateForSpell` (`:75-90`) correctly marks an unassigned row as needing a choice only when multiple sources exist. One ambiguous row therefore counts against every caster’s known/prepared cap before assignment.
- There is no manual-vs-legacy source kind on `CharacterSpell`. Worse, `characterSetup.ts:812-820` assigns the primary caster as the default for every source-less spell during edit; `characterSetup.test.ts:130-133` currently asserts that behavior. `CreateCharacterPage.tsx:576-587` also merges by slug.
- Effect: legacy/manual rows are not source-neutral through the edit wizard, and their limits/Prepared toggles cannot be trusted until a user happens to select a source.

**Repair plan:** persist an explicit source state (assigned class, manual, or legacy-unassigned) per instance; preserve source-less manual/legacy rows through edit/import; exclude unresolved/manual rows from class caps (or show a separate unassigned count) until explicitly assigned, then count exactly once for that source.

## Verification

`npx vitest run src/lib/levelGains.test.ts src/lib/levelUpSpells.test.ts src/lib/characterSetup.test.ts src/lib/spellcasting.test.ts src/storage/characterRepo.test.ts --maxWorkers=1` — PASS, 5 files / 50 tests. Existing green tests do not exercise duplicate same-slug grants, source-specific undo, or Combat’s reversed caster-order cases.
