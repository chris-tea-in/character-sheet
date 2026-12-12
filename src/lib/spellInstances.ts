import { generateId } from './uuid'
import type { CharacterSpell, SpellSource } from '../types/character'

export function normalizeSpellSlug(slug: string): string {
  return slug.replace(/^spell:/, '')
}

export function spellSourceKey(source?: SpellSource): string {
  return source ? `${source.classSlug}:${source.subclassSlug ?? ''}` : ''
}

export function spellGrantKey(spell: Pick<CharacterSpell, 'slug' | 'source'>): string {
  return `${normalizeSpellSlug(spell.slug)}\u0000${spellSourceKey(spell.source)}`
}

/** Ensure a payload has unique persisted row identities before it reaches SQL. */
export function ensureSpellInstanceIds(spells: CharacterSpell[]): CharacterSpell[] {
  const used = new Set<string>()
  return spells.map(spell => {
    let id = typeof spell.id === 'string' && spell.id.trim() ? spell.id : generateId()
    while (used.has(id)) id = generateId()
    used.add(id)
    return spell.id === id ? spell : { ...spell, id }
  })
}

/** Source-specific view used by spell preparation and slot-cap accounting. */
export function spellsForSource(
  spells: CharacterSpell[],
  source: SpellSource,
  casterCount: number,
): CharacterSpell[] {
  const sourceKey = spellSourceKey(source)
  return spells.filter(spell => spell.source
    ? spellSourceKey(spell.source) === sourceKey
    : casterCount === 1)
}

export function spellInstanceKey(spell: CharacterSpell, index = 0): string {
  return spell.id?.trim() || `legacy:${spellGrantKey(spell)}:${index}`
}

/** True when assigning `source` to one row would duplicate another grant. */
export function hasSpellGrantCollision(
  spells: CharacterSpell[],
  rowKey: string,
  source: SpellSource | undefined,
): boolean {
  if (!source) return false
  const rowIndex = spells.findIndex((spell, index) => spellInstanceKey(spell, index) === rowKey)
  if (rowIndex < 0) return false
  const slug = normalizeSpellSlug(spells[rowIndex].slug)
  const sourceKey = spellSourceKey(source)
  return spells.some((spell, index) => index !== rowIndex
    && normalizeSpellSlug(spell.slug) === slug
    && spellSourceKey(spell.source) === sourceKey)
}
