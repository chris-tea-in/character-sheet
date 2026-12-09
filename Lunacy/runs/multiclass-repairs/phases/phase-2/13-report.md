# Phase 2 / Step 13 report

## Control block

- Status: PASS — final-source browser proof completed after Step 12.
- Server: isolated `npm run dev -- --host 127.0.0.1` serving the current checkout; server stopped after verification.
- Driver: `13-ui.mjs` uses the package Playwright import, repository-relative fixtures, `BASE_URL`, fresh browser contexts, and nonzero exit on failed assertions. No production source was edited.

## Final-source lifecycle gates

- `node Lunacy/runs/multiclass-repairs/phases/phase-2/10-matrix.mjs` — PASS, 14/14. Every class again used the real `Level +` flow, selected the subclass at its catalog unlock, saved, reloaded, and undid the gain; HP/hit die, acquired feature, spell/resource, rollback, and browser-error assertions all passed.
- `node Lunacy/runs/multiclass-repairs/phases/phase-2/08-ui.mjs` — PASS, 8/8. Second-class add/remove, reload, Wizard/Cleric source picker, and Fighter HP/hit die survived on final source.

## ASI and feat rollback

`13-ui.mjs` performed two real Fighter 3 → 4 level-ups. The first chose STR +1 twice, then manually incremented STR once through the sheet; level-down removed only the recorded +2, leaving STR 11 and Level 3, and reload retained both. The second chose the Alert feat, manually incremented DEX once, then leveled down; Alert was removed while DEX 11 remained, and reload retained the result. Both browser contexts had no page/console errors.

## Two-source spell behavior

The final UI added Detect Magic once with Wizard 5 selected, marked that Wizard grant prepared, switched the real Spells-tab caster picker to Bard 1, and added Detect Magic again. Spells showed two rows with distinct persisted `wizard:` and `bard:` source values; both rows and source selectors survived reload. Combat then showed both source-specific rows and accepted a Bard source selection for the shared spell. This proves dual grants and source choice in both tabs, with INT 16 and CHA 18 providing distinct caster contexts.

## Verification and limits

- `node Lunacy/runs/multiclass-repairs/phases/phase-2/13-ui.mjs` — PASS, 14/14 assertions.
- No newly confirmed product bug, repair plan, scope expansion, commit, push, merge, or deployment was required.
- The spell proof uses Detect Magic and Wizard/Bard; it does not exhaustively cover every shared spell, caster order, subclass caster, random HP-roll mode, or all feat choice subflows. The 14-class matrix remains one representative subclass per local class.
