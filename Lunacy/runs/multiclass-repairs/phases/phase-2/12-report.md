# Step 12 — source identity and multiclass spell repair

Status: PASS (implementation complete; no commit or push)

## Scope

Implemented all four linked repairs from `11-report.md` against the actual
application paths. The compatibility contract is an optional persisted
`CharacterSpell.id` (stable per row); old payloads/rows remain readable and are
assigned an identity at the SQLite boundary. A slug is now only a catalog key,
never a row key.

## Repairs

1. **Row identity, SQL migration, and all writes.** `CharacterSpell.id` and
   `LevelGains.spellGrants` are declared in `src/types/character.ts:12-30,65-83`.
   `src/lib/spellInstances.ts:3-43` provides source/grant keys, ID repair,
   source filtering, and legacy row keys. Migration 25 rebuilds
   `character_spells` with `PRIMARY KEY (character_id, spell_instance_id)` and
   backfills old rows from their slug (`src/storage/migrations.ts:303-337`).
   `loadSpellsFor`/`syncSpells` handle v23/v24 schemas as well as v25
   (`src/storage/characterRepo.ts:110-218`), and insert/update/cloud upsert
   normalize IDs before writes (`characterRepo.ts:245,319,499`). The empty
   column default preserves direct legacy/manual SQL inserts so import integrity
   validation can still see an orphan row instead of failing at INSERT.

2. **Exact level-up undo.** `captureLevelGains` records complete added spell
   rows, including source and ID (`src/lib/levelGains.ts:19-28`); undo removes
   matching IDs, or consumes one legacy source/slug match at a time for old
   history (`levelGains.ts:43-70`). `LevelGainsReview` renders duplicate slugs
   as separate rows and submits `spellGrants` (`src/components/sheet/LevelGainsReview.tsx:25-52`).

3. **Creation/edit round trips and source-aware caps.** Edit-mode setup no
   longer stamps a source-less legacy spell with the primary class
   (`src/lib/characterSetup.ts:816-821`). `CreateCharacterPage.mergeSpells`
   preserves every existing row and compares incoming grants by source rather
   than slug (`src/pages/CreateCharacterPage.tsx:577-589`). SpellBlock adds and
   edits by `spellInstanceKey`, allows the same catalog spell for distinct class
   sources, and counts only the selected source (or source-less rows when there
   is exactly one caster) via `spellsForSource` (`src/components/sheet/SpellBlock.tsx:427-535,583-599,804-852`).

4. **Combat source resolution and caps.** CharacterPage passes all class and
   subclass catalogs into CombatTab (`src/pages/CharacterPage.tsx:1271-1285`).
   Combat resolves each row against its source's own caster kind and level,
   keeps unresolved legacy/manual rows visible for a source picker, disables
   their queue/roll until assigned, keys slot choice/queue/commit by row ID, and
   updates only that row (`src/components/sheet/combat/CombatTab.tsx:168-193,
   254-301,323-334,404-482`). Wizard/Bard order no longer changes prepared vs
   known behavior.

5. **Cloud/import uniqueness gate.** Shared validation now checks optional IDs
   for non-empty uniqueness and rejects duplicate `(slug, source)` grants while
   accepting the same slug with different IDs/sources (`shared/characterValidation.ts:280-302`).
   This validator is already used by the character API, cloud sync, and JSON
   import boundary, so incoming dual-grant payloads share one contract.

## Evidence

- Focused identity, undo, source setup, repository, migration, and shared
  validation: **6 files / 78 tests passed**.
- Full local suite excluding the pre-existing network-bound
  `functions/authority.test.ts`: **34 files / 473 tests passed**.
- `npx tsc --noEmit`: passed.
- `npm run typecheck:functions`: passed.
- `npm run build`: passed (data pipeline emitted only the existing two `_review`
  warnings; Vite emitted only the existing chunk-size/Browserslist notices).
- Full `npm test` was attempted. All ordinary tests passed, but the authority
  suite cannot connect to its local Miniflare port in this sandbox
  (`connect EACCES 127.0.0.1`); this is an environment restriction, not a test
  assertion failure.
- The project preflight helper was attempted before runtime checks but the
  managed Windows Python launcher was unavailable; subsequent Node checks above
  ran successfully.

## Repair plan / handoff

No further product repair is pending for this step. Parent should review the
shared dirty worktree, preserve the immutable step-11 and step-12 reports, and
run the authority suite in an environment that permits its local worker port
before any feature-branch push.
