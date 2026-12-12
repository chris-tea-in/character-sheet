# Multiclass repairs

Repair the seven findings from the multiclass audit. The existing workspace contains earlier subclass selection, level-gain undo, and duplicate-spell fixes. Build on those changes. The user asked to deploy Lunacy for implementation and requested a separate plan for each bug. This run covers local implementation and verification.

## Phase 1 — Level changes and proficiencies

### 01. Preserve spent spell slots through level changes

Remove the level-up reset in LevelUpDialog. Compute effective pools before and after a class change in the sheet, using the same rules as Combat and Spells. Carry spent slots by pool kind and level. Move Pact usage when its storage key changes between a pure pact pool and a mixed profile. Keep spent counters for a pool whose capacity temporarily decreases so undo/re-add cannot refund slots. Design for existing data and rest resets. Verify Fighter/Wizard, Wizard/Warlock in both orders, same-level standard and pact slots, pact slot tier changes, and add/undo/reload.

### 02. Clear counters for features lost on level-down

Compare class and subclass feature/resource eligibility before and after the change. Clear counters for features that disappear, preserve counters for still-eligible resources, and handle counters that exceed a reduced maximum without allowing a refund. Use existing feature and class ability helpers. Verify Monk 2 → 1 → 2, Druid 2 → 1 → 2, Sorcerer points, Battle Master groups, and another class's spent resources.

### 03. Apply multiclass armor and weapon proficiencies

Derive starting-class proficiencies from the full catalog and secondary-class proficiencies from the project's edition rules. Keep racial, feat, subclass, item, and manual grants and their existing ledger sources. Verify every class entry, Wizard/Fighter in both orders, Cleric domain armor, Hexblade, and class removal. This step covers armor and weapons.

## Phase 2 — Spellcasting by the class that granted it

### 04. Prompt for the full first preparation allowance

Calculate the old allowance only if the target class was already casting or preparing spells. Use class level and its own ability modifier. Verify Paladin 1 → 2 at CHA +3 yields four initial picks and later levels use the capacity delta. Cover level-one Artificer and prepared full casters plus Ranger known spells.

### 05. Include spellcasting subclasses in spell profiles

Extend the existing spellcasting resolver to account for Eldritch Knight, Arcane Trickster, and Profane Soul, including unlock level, spell access and progression, standard multiclass contributions, and pact pools. Check catalog fields first and represent only necessary missing mechanics. Use the same resolver for level-up, Combat, Spells, and the wizard wherever those surfaces consume caster rules. Verify all three subclasses with a martial primary, with another standard caster, and on level-down below the unlock.

### 06. Use the originating class for spell attacks and save DCs

Record class provenance for spells chosen at creation, level-up, and from the sheet. Trace local SQLite, character JSON, imports, exports, and backup/sync. If a spell can be granted by more than one class, allow a usable source selection. Preserve manual spells and give legacy ambiguous entries an explicit source selection. Resolve casting ability, bonuses, and ledger provenance from the chosen source, including the combat roll path. Verify Wizard 5 / Cleric 1 with different INT and WIS, reversed class order, shared spell sources, older characters, and level-down of one source.

### 07. Use the selected caster in the sheet spell picker

Show learned and prepared controls using the selected class's level, eligible spells, and own preparation/known limits. Reuse the resolver and source contract from 05 and 06. Shared slot levels control casting and upcasting. Each class's own level controls spell access. Verify Fighter/Wizard, Wizard/Cleric, Wizard/Warlock, half casters, and a spellcasting subclass, including reopen and reload.

## Acceptance

The user's pasted desktop handoff requires reproduction of the reported “Change could not be saved” warning through the sheet, plus reload proof for a second class. Compare to e8cc45a96d9123cf78a6ef922b23d703bc3c8efd if useful. Distinguish observed failures from historical reports. Verify final-class-level removal, remaining grants/manual edits and legacy histories. Report actual class/subclass coverage including HP, hit dice, ASI/feats and resources. For each confirmed bug record a separate plan, cause, affected code and regression proof. Push the scoped feature branch at completion.

Workers run focused regression checks for their final edits. At each phase boundary review interacting diffs and run the production build and frontend suite. After the last phase, replay the 14-class matrix with at least one subclass per class through adding levels, save/reload, and removing levels. Include prepared, known, pact, subclass, and martial paths plus a Playwright sample if the environment can run it. Record gaps precisely.
