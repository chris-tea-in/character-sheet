# Phase 2 / Step 04 report

## Control block

- Status: PASS for the assigned spellcasting-helper implementation; local only.
- Scope: `src/lib/spellcasting.ts` and `src/lib/spellcasting.test.ts`.
- Ownership boundary: preserved the existing step-01 slot-profile/reconciliation changes; no CharacterPage, feature-helper, UI, upload, or deployment edits.
- Durable behavior: a pre-unlock class level contributes zero old prepared allowance; the first prepared level grants the full allowance from that class level and its casting modifier.
- Existing prepared casters use the capacity delta, while known casters retain their table delta.

## Implementation

- Updated `getSpellsKnownIncrease()` so the old prepared allowance is calculated only when `oldInfo.casterKind === 'prepared'`.
- This fixes Paladin 1 -> 2 with CHA +3 from one prompt to the full four initial prepared picks, without changing later-level deltas.
- Added regression coverage for Paladin unlock + later delta, level-one Artificer prepared/cantrip allowance, full-caster delta, and Ranger known-spell unlock + delta.

## Verification

- `npm test -- --run src/lib/spellcasting.test.ts` - PASS, 15/15.
- `npm run build` - PASS; data pipeline, `tsc -b`, and Vite production build completed (903 entries, 1,156 equipment items). Existing `_review` and large-chunk warnings remain.
- `git diff --check` - PASS.

No source upload, deployment, commit, or merge was performed.
