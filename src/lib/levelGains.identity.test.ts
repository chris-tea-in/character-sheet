import { describe, expect, it } from 'vitest'
import type { Character } from '../types/character'
import { captureLevelGains, hasAmbiguousLegacySpellGains, legacySafeSpellInstanceKeys, undoLevelGains } from './levelGains'

const base = (spells: Character['spells']): Character => ({
  id: 'c1', name: 'Test', race: '', subrace: null, class: 'wizard', subclass: null,
  background: '', level: 1, classes: [{ classSlug: 'wizard', subclassSlug: null, level: 1 }],
  xp: 0, progressionType: 'milestone', alignment: '', languages: [], legacyLanguages: [],
  backstory: '', abilities: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 },
  raceAsiChoices: [], maxHp: 5, currentHp: 5, tempHp: 0, armorClass: 10, speed: 30,
  initiativeBonus: 0, spellBonusModifier: 0, homebrewAllWeaponsProficient: false,
  deathSaves: { successes: 0, failures: 0 }, hitDiceUsed: 0, hitDiceUsedByClass: {},
  inspiration: false, conditions: { active: [], exhaustion: 0 }, skillProficiencies: {},
  savingThrowProficiencies: [], ledgerOverrides: { disabled: [], overrides: {}, custom: {} },
  spells, spellSlotsUsed: {}, personalityTraits: '', ideals: '', bonds: '', flaws: '', notes: '',
  equipment: [], currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, feats: [], featChoices: {},
  toolProficiencies: [], classFeatureChoices: {}, featureResourcesUsed: {}, customWeapons: [],
  customArmor: [], customFeats: [], customItems: [], customSpells: [], customTools: [], customRaces: [],
  campaignId: null, disguiseClass: false, disguiseAs: '', sheetPrivacy: {}, createdAt: 1, updatedAt: 1,
})

describe('level gains spell identity', () => {
  it('captures and undoes only the granted source row', () => {
    const before = base([{ id: 'wizard-row', slug: 'shield', prepared: true,
      source: { classSlug: 'wizard', subclassSlug: null } }])
    const after = [...before.spells, { id: 'bard-row', slug: 'shield', prepared: false,
      source: { classSlug: 'bard', subclassSlug: null } }]
    const gains = captureLevelGains(before, { spells: after })
    expect(gains.spellGrants).toEqual([{ id: 'bard-row', slug: 'shield', prepared: false,
      source: { classSlug: 'bard', subclassSlug: null } }])
    expect(undoLevelGains(base(after), gains).spells).toEqual([before.spells[0]])
  })

  it('flags a sole different-class row instead of consuming it as a legacy gain', () => {
    const current = base([{ id: 'bard-row', slug: 'shield', prepared: false,
      source: { classSlug: 'bard', subclassSlug: null } }])
    const gains = { spells: ['shield'] }
    const owner = { classSlug: 'wizard', subclassSlug: null }
    expect(hasAmbiguousLegacySpellGains(current, gains, owner)).toBe(true)
    expect(undoLevelGains(current, gains, owner).spells).toEqual(current.spells)
  })

  it('flags source-less/manual rows and only auto-removes a unique owned row', () => {
    const manual = base([{ id: 'manual-row', slug: 'shield', prepared: false }])
    const gains = { spells: ['shield'] }
    const owner = { classSlug: 'wizard', subclassSlug: null }
    expect(hasAmbiguousLegacySpellGains(manual, gains, owner)).toBe(true)
    expect(legacySafeSpellInstanceKeys(manual, gains, owner)).toEqual(new Set())
    expect(undoLevelGains(manual, gains, owner).spells).toEqual(manual.spells)

    const owned = base([{ id: 'wizard-row', slug: 'shield', prepared: false,
      source: owner }])
    expect(hasAmbiguousLegacySpellGains(owned, gains, owner)).toBe(false)
    expect(legacySafeSpellInstanceKeys(owned, gains, owner)).toEqual(new Set(['wizard-row']))
    expect(undoLevelGains(owned, gains, owner).spells).toEqual([])
  })

  it('retains both rows when reversed class order leaves ownership ambiguous', () => {
    const current = base([
      { id: 'wizard-row', slug: 'shield', prepared: false,
        source: { classSlug: 'wizard', subclassSlug: null } },
      { id: 'bard-row', slug: 'shield', prepared: false,
        source: { classSlug: 'bard', subclassSlug: null } },
    ])
    current.classes = [
      { classSlug: 'bard', subclassSlug: null, level: 1 },
      { classSlug: 'wizard', subclassSlug: null, level: 1 },
    ]
    const gains = { spells: ['shield'] }
    const owner = { classSlug: 'bard', subclassSlug: null }
    expect(hasAmbiguousLegacySpellGains(current, gains, owner)).toBe(true)
    expect(undoLevelGains(current, gains, owner).spells).toEqual(current.spells)
  })
})
