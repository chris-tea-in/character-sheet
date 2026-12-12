# Phase 2 steps

| Step | Ownership | Dependency | Report |
|---|---|---|---|
| 04 | First prepared spell allowance at unlock. Spellcasting helper and regression tests. | 01 | 04-report.md |
| 05 | Spellcasting subclasses and integration with existing slot and spell access math. | 04 and phase 1 gate | 05-report.md |
| 06 | Class provenance and spell attacks/DC. Storage, sync compatibility, imports/exports, relevant spell write and roll paths. | 05 | 06-report.md |
| 07 | Class-specific picker, known/prepared counts, and spellbook UI. | 06 | 07-report.md |
| 08 | Integrated all-class verification and bounded repair of regressions. | 07 | 08-report.md |
| 09 | Independently reproduce the historical second-class save warning through the sheet at the pushed checkpoint. Isolated source snapshot, testing only, record exact observations and optional regression plan. | none | 09-report.md |
| 10 | Exercise actual class level gain and subclass selection at unlock for all 14 class samples, then save/reload/undo. Vary assertions across the matrix. Make the gate drivers portable and fail on missing expectations. | 08 | 10-report.md |
| 11 | Independent read-only review of spell source identity, duplicate grants, prepare limits and undo ownership. Compare normal entry points with regression tests; supply exact code pointers and confirmed per-bug repair plans. | 07 | 11-report.md |
| 12 | Repair 11-A through 11-D using the four per-bug plans in 11-report.md. Own all product/test edits concerning spells, identity, history, storage and UI. Verify existing DB migration, import, edit, level gain/undo, per-source caps and Combat in both orders. | 11 | 12-report.md |
| 13 | On final source run the lifecycle matrix and UI sample, plus real ASI/feat rollback with a manual edit, and a two-source spell in the Spells and Combat tabs. Record precise evidence. | 10, 12 | 13-report.md |
| 14 | Repair legacy slug-only history with multiple current grants. CharacterPage currently auto-applies undoLevelGains, which consumes the first row regardless of class, and review prechecks every matching slug. Enter explicit review for ambiguous ownership, default to retaining uncertain grants, and match nonempty IDs or grant keys. Cover reversed order, manual rows, and review selections. | 12 | 14-report.md |
| 15 | On fix/legacy-level-removal, remove just the level by default when its gain record is absent, partial, or ambiguous. Keep every other stored value (including both HP fields and spell ownership); let the player optionally choose specific removals manually. Apply automatic undo only to complete records. Verify level-down, last class level, cancel, manual choices, automatic history and reload against real storage. | 14 | 15-report.md |

Gate: Full phase acceptance from PLAN.md. Sample a martial primary with a spellcasting subclass and two classes using different casting abilities.
