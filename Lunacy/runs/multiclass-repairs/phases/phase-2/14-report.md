# Step 14 — legacy history ambiguity and source-collision repair

Status: PASS (implementation complete; no commit or push)

## Confirmed gate defects

- `CharacterPage.handleClassLevelDrop` had no owner context for legacy
  slug-only `LevelGains.spells`, so `undoLevelGains` could consume the first
  matching row even when the sole row was owned by another class or was
  source-less/manual.
- `LevelGainsReview` defaulted every same-slug row checked from legacy history,
  making ambiguous ownership an automatic removal.
- SpellBlock and Combat source reassignment had no same-slug/same-source guard,
  so switching one row onto an already-owned source could create invalid local
  duplicate grants.

The pre-repair plan is immutable at `14-plan.md` (SHA-256
`76230A369D2EDBEBCF95CB5BDFAAC1A0325909C0DE6FA355876FF0D31520CAF9`).

## Repairs

1. `hasAmbiguousLegacySpellGains` now recognizes a legacy slug as automatic
   only when exactly one current row exists and its explicit source class is the
   class being leveled down (`src/lib/levelGains.ts:35-54`). CharacterPage passes
   the target class and routes ambiguous legacy history to explicit review
   (`src/pages/CharacterPage.tsx:1016-1043`). This catches reversed class order,
   another-class ownership, source-less/manual rows, and multiple current rows.
2. `undoLevelGains` accepts the owner context. Its legacy branch retains all
   rows when ambiguity remains and only removes a uniquely owned row; exact
   `spellGrants` still matches nonempty IDs or grant keys (`src/lib/levelGains.ts:80-139`).
3. Review preselection is conservative. `legacySafeSpellInstanceKeys` computes
   only uniquely target-owned legacy rows (`src/lib/levelGains.ts:56-78`), and
   `LevelGainsReview` uses exact IDs/grant keys for modern history or those safe
   legacy keys otherwise (`src/components/sheet/LevelGainsReview.tsx:15-55`).
   Ambiguous rows start unchecked; explicit user selections are converted to
   `spellGrants` for exact undo.
4. `hasSpellGrantCollision` rejects assigning a row to a source that already
   owns the same normalized slug (`src/lib/spellInstances.ts:44-58`). Both
   source selectors no-op on collision (`SpellBlock.tsx:524-535`,
   `CombatTab.tsx:350-361`), and edit merge de-duplicates incoming grant keys
   without collapsing distinct existing sources (`CreateCharacterPage.tsx:577-594`).

## Regression evidence

- Focused step-14 plus existing history/storage/setup tests: **5 files / 29
  tests passed**, then expanded identity/legacy coverage: **7 tests passed**.
- Full local suite excluding the sandbox-blocked authority worker:
  **34 files / 477 tests passed**.
- `npx tsc --noEmit`: passed.
- `npm run typecheck:functions`: passed.
- `npm run build`: passed; only existing data `_review`, bundle-size, and
  Browserslist notices were emitted.
- Full `npm test -- --maxWorkers=1`: **34 files / 477 tests passed** and 41
  authority tests skipped; the authority suite fails before assertions because
  this managed sandbox denies its Miniflare localhost connection
  (`connect EACCES 127.0.0.1`).

No commit or push was performed. Parent should preserve this report and the
separate immutable plan, then rerun the authority worker in an environment that
permits its local port before branch integration.
