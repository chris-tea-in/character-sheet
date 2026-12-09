# Step 14 repair plan — legacy history ambiguity and source collisions

Confirmed defects:

- `CharacterPage.handleClassLevelDrop` calls `undoLevelGains` without the class
  that owns the history. The legacy slug-only branch consumes the first matching
  row, including a sole row sourced by another class or a source-less/manual row.
- `LevelGainsReview` defaults every current row whose slug appears in legacy
  `gains.spells`, so ambiguous ownership is silently selected for removal.
- `SpellBlock.updateSpellSource` and `CombatTab.updateSpellSource` update a row
  by instance ID but do not reject assigning a slug to a source already owning
  that slug. Edit merge can likewise append duplicate incoming grant keys.

Repair sequence:

1. Add an owner-aware legacy precheck that treats a slug as automatic only when
   exactly one current row exists, it has the level-down class as its source,
   and the legacy history records one copy. Any other current row (different
   source, source-less/manual, or multiple rows) requires review.
2. Pass the target class into `undoLevelGains`; for legacy slug-only history,
   remove only uniquely target-owned rows and retain uncertain rows. Exact
   `spellGrants` history continues to match nonempty IDs/grant keys.
3. Make `LevelGainsReview` default-check only exact IDs or uniquely target-owned
   legacy rows. Ambiguous rows start unchecked, so the user explicitly selects
   what to remove.
4. Add a shared instance/source collision predicate and make both spell source
   selectors no-op on a collision. Ensure edit merge de-duplicates incoming
   grant keys without altering existing distinct-source rows.
5. Add regressions for reversed class order, a sole different-class row, a
   source-less/manual row, review selection, and source reassignment collisions;
   run focused and full feasible verification.
