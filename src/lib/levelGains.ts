import type { AbilityName, Character, LevelGains, NewCharacter, SpellSource } from '../types/character'
import { normalizeSpellSlug, spellGrantKey, spellInstanceKey } from './spellInstances'

function added(after: string[] = [], before: string[] = []) {
  return after.filter(value => !before.includes(value))
}

/**
 * A gain record is complete only when it has every field emitted by
 * captureLevelGains. Check property presence rather than truthiness: an
 * explicit zero HP delta is a valid captured result, while old `{}` and
 * hand-edited/partial records must never trigger automatic undo.
 */
export function isCompleteLevelGains(gains: LevelGains | undefined): gains is LevelGains {
  if (!gains || gains.needsReview) return false
  return Number.isFinite(gains.hp)
    && gains.abilities !== undefined
    && gains.features !== undefined
    && Array.isArray(gains.spells)
    && Array.isArray(gains.spellGrants)
    && gains.spellGrants.length === gains.spells.length
    && Array.isArray(gains.feats)
}

export function captureLevelGains(c: Character, changes: Partial<NewCharacter>): LevelGains {
  const abilities: LevelGains['abilities'] = {}
  for (const key of Object.keys(c.abilities) as AbilityName[]) {
    const delta = (changes.abilities ?? c.abilities)[key] - c.abilities[key]
    if (delta > 0) abilities[key] = delta
  }
  const features: Record<string, string[]> = {}
  for (const [key, picks] of Object.entries(changes.classFeatureChoices ?? {})) {
    const additions = added(picks, c.classFeatureChoices[key])
    if (additions.length) features[key] = additions
  }
  const beforeSpellGrants = new Set(c.spells.map(spellGrantKey))
  const addedSpells = (changes.spells ?? c.spells).filter(spell => !beforeSpellGrants.has(spellGrantKey(spell)))
  return {
    hp: (changes.maxHp ?? c.maxHp) - c.maxHp,
    abilities, features,
    spells: added(addedSpells.map(s => s.slug), []),
    spellGrants: addedSpells,
    feats: added(changes.feats, c.feats),
  }
}

/**
 * Legacy history recorded only slugs. It is safe to auto-undo one only when
 * exactly one current row exists and that row is explicitly owned by the class
 * whose level is being removed. Everything else needs an explicit review.
 */
export function hasAmbiguousLegacySpellGains(
  c: Character,
  gains: LevelGains,
  owner: SpellSource,
): boolean {
  if (gains.spellGrants?.length || !gains.spells?.length) return false
  const counts = new Map<string, number>()
  for (const slug of gains.spells) {
    const key = normalizeSpellSlug(slug)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const [slug, count] of counts) {
    const rows = c.spells.filter(spell => normalizeSpellSlug(spell.slug) === slug)
    if (!rows.length) continue
    const owned = rows.filter(spell => spell.source?.classSlug === owner.classSlug)
    if (count !== 1 || rows.length !== 1 || owned.length !== 1) return true
  }
  return false
}

/** Rows a review dialog may safely preselect from slug-only history. */
export function legacySafeSpellInstanceKeys(
  c: Character,
  gains: LevelGains,
  owner: SpellSource,
): Set<string> {
  const safe = new Set<string>()
  if (gains.spellGrants?.length || !gains.spells?.length) return safe
  const counts = new Map<string, number>()
  for (const slug of gains.spells) {
    const key = normalizeSpellSlug(slug)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const [slug, count] of counts) {
    const rows = c.spells
      .map((spell, index) => ({ spell, index }))
      .filter(({ spell }) => normalizeSpellSlug(spell.slug) === slug)
    const owned = rows.filter(({ spell }) => spell.source?.classSlug === owner.classSlug)
    if (count === 1 && rows.length === 1 && owned.length === 1) {
      safe.add(spellInstanceKey(rows[0].spell, rows[0].index))
    }
  }
  return safe
}

export function undoLevelGains(
  c: Character,
  gains: LevelGains,
  owner?: SpellSource,
): Partial<NewCharacter> {
  const changes: Partial<NewCharacter> = {}
  if (gains.hp) {
    changes.maxHp = Math.max(0, c.maxHp - gains.hp)
    changes.currentHp = Math.max(0, c.currentHp - gains.hp)
  }
  if (gains.abilities) {
    const scores = { ...c.abilities }
    for (const ab of Object.keys(gains.abilities) as AbilityName[]) {
      scores[ab] = Math.max(1, scores[ab] - (gains.abilities[ab] ?? 0))
    }
    changes.abilities = scores
  }
  if (gains.spellGrants?.length) {
    const ids = new Set(gains.spellGrants.map(spell => spell.id).filter((id): id is string => Boolean(id)))
    const grants = new Map<string, number>()
    for (const spell of gains.spellGrants) {
      if (!spell.id) grants.set(spellGrantKey(spell), (grants.get(spellGrantKey(spell)) ?? 0) + 1)
    }
    changes.spells = c.spells.filter(spell => {
      if (spell.id && ids.has(spell.id)) return false
      const key = spellGrantKey(spell)
      const remaining = grants.get(key) ?? 0
      if (remaining > 0) {
        grants.set(key, remaining - 1)
        return false
      }
      return true
    })
  } else if (gains.spells?.length) {
    // Legacy level-up snapshots only knew slugs; consume one matching row per
    // recorded slug so a shared spell grant is never removed wholesale.
    if (owner && hasAmbiguousLegacySpellGains(c, gains, owner)) {
      changes.spells = c.spells
      return changes
    }
    const remaining = new Map<string, number>()
    for (const slug of gains.spells) {
      const key = normalizeSpellSlug(slug)
      remaining.set(key, (remaining.get(key) ?? 0) + 1)
    }
    changes.spells = c.spells.filter(spell => {
      const key = normalizeSpellSlug(spell.slug)
      const count = remaining.get(key) ?? 0
      const ownedByLevelDownClass = !owner || spell.source?.classSlug === owner.classSlug
      if (count > 0 && ownedByLevelDownClass) {
        remaining.set(key, count - 1)
        return false
      }
      return true
    })
  }
  if (gains.feats?.length) {
    changes.feats = added(c.feats, gains.feats)
    changes.featChoices = { ...c.featChoices }
    for (const slug of gains.feats) delete changes.featChoices[slug]
  }
  if (gains.features) {
    changes.classFeatureChoices = { ...c.classFeatureChoices }
    for (const [key, picks] of Object.entries(gains.features)) {
      changes.classFeatureChoices[key] = added(c.classFeatureChoices[key], picks)
    }
  }
  if (gains.skills?.length) {
    changes.skillProficiencies = { ...c.skillProficiencies }
    for (const skill of gains.skills) {
      if (changes.skillProficiencies[skill] === 'proficient') delete changes.skillProficiencies[skill]
    }
  }
  if (gains.tools?.length) changes.toolProficiencies = added(c.toolProficiencies, gains.tools)
  return changes
}
