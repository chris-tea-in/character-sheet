# Phase 2 / Step 07 report

## Control block

- Status: PASS for per-class spell picker, known/prepared counts, and sheet wiring; local only.
- Scope: selected caster source in SpellBlock, class-specific spell-list filtering, owning-level limits, shared slot display, subclass caster support, and focused regressions.
- Ownership boundary: integrated all-class phase gate (step 08) and historical checkpoint reproduction (step 09) remain outstanding.
- No commit, push, merge, upload, or deployment was performed.

## Durable implementation

- `SpellBlock` now receives the full class-entry/catalog context and derives active caster choices with `getSpellSourceChoices`; a multiclass sheet exposes a “Spellcasting class” picker keyed by class/subclass source.
- The selected caster owns spell-list filtering, class level, casting ability, known/prepared kind, cantrip allowance, and learned/prepared counts. Shared multiclass slots remain the slot/upcast profile.
- New `getSpellPickerLimits()` centralizes per-source count semantics. Source-less legacy spells stay visible for review; new sheet additions persist the selected source. Eldritch Knight, Arcane Trickster, and Profane Soul use their resolver-provided list and progression.
- `CharacterPage` and shared `CharacterSheetBlocks` pass class entries/catalogs into the picker. Existing “Spells Known” card selectors remain compatible.

## Verification

- `npx vitest run src/lib/spellcasting.test.ts src/components/sheet/CharacterSheetBlocks.test.ts` — PASS, 25/25.
- `npx tsc -b` — PASS.
- `npm run build` — PASS; data pipeline, type-check, Vite/PWA build completed (903 entries, 1,156 equipment items).
- `npm test` — 466 passed, 41 skipped; one known environment-red `functions/authority.test.ts` suite failed because sandbox loopback fetch was denied (`EACCES 127.0.0.1`).
- Playwright UI sample against `verify-multi.json` — PASS: picker options `Bard · Lv 5` / `Paladin · Lv 3`; summaries `Known 0/8` and `Prepared 0/4`; spell card excludes Lay on Hands; reload resets selection to `bard:`.
- `git diff --check` — PASS; only existing line-ending warnings were reported.
- Runtime preflight was attempted but the configured Python/WindowsApps alias was inaccessible; Node 24.15.0/npm 11.12.1 executed the checks above.
