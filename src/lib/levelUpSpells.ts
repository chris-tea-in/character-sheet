import type { CharacterSpell, SpellSource } from '../types/character'
import type { ClassData, SubclassData } from '../types/data'
import { getSpellcastingInfo, isSpellbookCaster } from './spellcasting'
import { generateId } from './uuid'
import { spellGrantKey } from './spellInstances'

/** Level-up picks follow the same preparation policy as the sheet's Add spell action. */
export function buildLevelUpSpells(
  cls: ClassData,
  level: number,
  cantrips: string[],
  spells: string[],
  known: CharacterSpell[] = [],
  subclass?: SubclassData,
  source?: SpellSource,
): CharacterSpell[] {
  const prepared = getSpellcastingInfo(cls, level, subclass).casterKind === 'prepared'
    && !isSpellbookCaster(cls.slug)
  const seen = new Set(known.map(spellGrantKey))
  return [
    ...cantrips.map(slug => ({ id: generateId(), slug, prepared: false, ...(source ? { source } : {}) })),
    ...spells.map(slug => ({ id: generateId(), slug, prepared, ...(source ? { source } : {}) })),
  ].filter(spell => {
    const key = spellGrantKey(spell)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
