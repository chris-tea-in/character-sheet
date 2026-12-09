# Phase 1 / Step 02 - Feature-resource cleanup on level-down

## Control block

- Status: PASS; implementation and verification complete locally.
- Scope: `src/lib/classFeatures.ts`, `src/lib/classFeatures.test.ts`, and the
  level-down transition in `src/pages/CharacterPage.tsx`.
- Ownership boundary: no edits to step 04's spell-allowance surface; the shared
  dirty baseline remains intact. No source upload, deployment, commit, or merge.
- Durable behavior: counters for resources that disappear are removed; counters
  for still-eligible resources are preserved unchanged, including over-cap spent
  values when a level drop reduces the maximum.

## Implementation

- Added `reconcileFeatureResourceUsage()`, using `applicableGroups()`,
  `resourceCount()`, `earnedAbilities()`, and `owningClassLevel()` to compare
  class/subclass resource eligibility before and after a transition.
- Wired `CharacterPage` level-down writes through the helper. Removing a class or
  crossing a subclass/resource unlock clears only the lost resource keys; another
  class's counters and unknown homebrew keys are retained.
- Existing choice cleanup on complete class removal remains in place; resource
  usage is reconciled independently so a secondary class is not reset.

## Verification

- `npm exec vitest run src/lib/classFeatures.test.ts src/lib/levelGains.test.ts src/lib/resourceRecovery.test.ts` - PASS, 3 files / 49 tests.
- `npx tsc -b --pretty false` - PASS.
- `npm run build` - PASS; data pipeline built 903 entries + 1,156 equipment items and Vite production build completed. Existing two `_review` notes and large-chunk advisory remain.
- `git diff --check` - PASS.

## Coverage

Focused tests cover Monk 2 -> 1 -> 2 Ki removal/reacquisition, Druid Wild Shape,
Sorcerer points, subclass ability loss, Battle Master resource retention across a
reduced maximum, another class's spent resource, and forward-compatible unknown
usage keys.
