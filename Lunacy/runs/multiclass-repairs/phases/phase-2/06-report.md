# Phase 2 / Step 06 report

## Control block

- Status: PASS for class-provenance spell attacks/DCs and compatibility paths; local only.
- Scope: spell source identity, render-time source profiles, creation/level-up/sheet roll paths, SQLite/JSON/sync compatibility, and focused regressions.
- Ownership boundary: per-caster picker limits/selection UX remains with step 07; shared slot math remains with step 05.
- No branch switch, commit, push, merge, upload, or deployment was performed.

## Durable implementation

- `CharacterSpell.source` stores the granting class/subclass (`classSlug`, `subclassSlug`); migration 24 adds nullable SQLite columns and repository insert/update/upsert/read paths round-trip them. Older rows remain source-less and readable.
- Creation and level-up spell writes record the owning caster source. Manual/homebrew spells from a non-caster stay source-less. Edit-wizard class changes and sheet/level changes reconcile removed or below-unlock sources while retaining the spell.
- `deriveCharacterStats` emits independent `spellcastingBySource` profiles. Casting ability, proficiency, active item bonuses, manual focus override, and ledger breakdowns are resolved per source; Hemocraft chooses the higher INT/WIS ability.
- SpellBlock and CombatTab source selection use the persisted source and dispatch attack/heal rolls with that source's attack/DC/ability stats. Legacy ambiguous spells expose a source selector; shared spell-list sources remain selectable.
- JSON export/import and cloud/backup data retain source fields through the existing character blob; shared validation accepts optional source records.

## Verification

- `npm test` - 464 passed, 41 skipped; one unrelated `functions/authority.test.ts` suite failed because the sandbox denied `fetch` to `127.0.0.1:64435` (`EACCES`).
- `npm run build` - PASS; data pipeline, `tsc -b`, and Vite/PWA production build completed (903 entries, 1,156 equipment items). Existing `_review`, Browserslist, and large-chunk warnings remain.
- `git diff --check` - PASS; existing line-ending warnings only.
- Runtime preflight was attempted but could not run: the configured Python/py WindowsApps aliases were inaccessible; Node 24.15.0/npm 11.12.1 ran the checks above.
