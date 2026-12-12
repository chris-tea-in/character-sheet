# Phase 2 / Step 09 evidence

Observed 2026-12-08 17:20:33 -08:00 against `e8cc45a96d9123cf78a6ef922b23d703bc3c8efd`.

## Isolated source

- Created an archive extraction at `C:\Users\buyp1\.codex\visualizations\2026\12\09\01a2584c-2e2b-7fd2-95fe-5b4802b6a2c0\historical-e8cc45a` with `git archive`.
- Copied the current gitignored `data/` catalog into that extraction; copied the existing `node_modules/` only for local execution. No tracked source was edited.
- `project_preflight.py runtime` was attempted. Direct Node was `v24.15.0` / npm `11.12.1`; the offline npm child probe was incomplete because npm tried to resolve an uncached `node` package. The archive has no `.git`, so the read-only Git snapshot probe is not applicable to the extracted source.

## Build and UI checks

- `npm run build:data` — PASS; 903 entries, 1,156 equipment items, 16 class-feature groups; two existing `_review` warnings.
- Started the extracted app with `npm run dev -- --host 127.0.0.1 --port 4174` and drove it with Playwright 1.61 / the installed Chromium headless shell.
- Full v2 seed (`Wizard 1`, `classes[]` present): Sheet `Level +` → `Add new class (multiclass)` → `Cleric` → `Select` → `Level Up anyway`. Result: `Wizard 1 / Cleric 1`; no `Change could not be saved` text, no console/page errors; reload retained `Cleric 1`.
- Legacy seed (same character with `classes[]`, `legacyLanguages`, and modern optional fields omitted): the same direct level-up path also produced `Wizard 1 / Cleric 1`; no warning/errors; reload retained the second class.
- Two-class seed (`Wizard 1 / Cleric 1`): sheet removal of Cleric, and separately removal of primary Wizard while retaining Cleric, both committed and rendered the remaining class without the warning.
