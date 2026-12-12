# Phase 2 / Step 09 report

## Control block

- Status: PASS — historical UI reproduction completed; the reported warning was not reproducible at the requested checkpoint.
- Source under test: `e8cc45a96d9123cf78a6ef922b23d703bc3c8efd` (`fix/remove-first-class-level`), tested from an isolated archive extraction.
- Scope: sheet-driven second-class add, reload persistence, legacy character compatibility, and final-class/primary-class removal. No production files or the active worker's checkout were changed.
- Evidence: `Lunacy/runs/multiclass-repairs/phases/phase-2/09-evidence.md`.

## Result and cause assessment

The supported sheet flow (`Level +` → `Add new class` → `Cleric` → `Level Up anyway`) saved `Wizard 1 / Cleric 1`, produced no `Change could not be saved` banner, emitted no browser errors, and retained the second class after reload. The same result held for a legacy import with no `classes[]`. Removing the secondary class and removing the primary class while retaining the secondary also saved successfully.

No failure was observed, so there is no confirmed historical cause or affected production path to repair. The `storageError` branch is only reached after a repository SQL exception; all exercised sheet writes produced valid payloads and completed. The desktop handoff remains a historical report, not a reproduced defect at e8.

## Separate regression plan

Keep a Playwright regression covering both a modern and legacy seed: add a second caster through the sheet, assert the absence of the save-warning text and browser errors, reload and assert both class entries, then remove the secondary and primary entries in separate runs and assert the remaining class. Keep a focused store/repository failure test that injects an update exception and asserts the existing `storageError` banner, since that is a distinct BUG-40 contract from multiclass persistence.

## Verification

- `npm run build:data` — PASS (903 entries, 1,156 equipment items; existing `_review` warnings only).
- Isolated Vite + Playwright UI matrix — PASS as described above; no warning reproduced.
- No commit, push, merge, deployment, or active-checkout source edit performed.
