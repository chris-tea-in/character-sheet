import { describe, it, expect } from 'vitest'
import {
  getSpellSlotPools,
  getSpellSlotProfile,
  getSpellcastingInfo,
  getSpellPickerLimits,
  getSpellsKnownIncrease,
  getSpellSourceChoices,
  getSpellSourceChoicesForSpell,
  normalizeSpellSlotUsage,
  reconcileSpellSlotUsage,
  resolveCastingAbility,
  reconcileSpellSources,
  spellSourceKey,
  PACT_SLOT_KEY,
} from './spellcasting'
import type { ClassData, SubclassData } from '../types/data'

// A minimal "known" caster (Bard-shaped). getSpellcastingInfo classifies it 'known'
// because the level entry carries a "Spells Known" key. Counts mirror the real Bard
// table at the levels the BUG-94 repro hinges on: L1 = {4 spells, 2 cantrips},
// L5 = {8 spells, 3 cantrips}. Only the fields the spellcasting helpers read are real.
function knownCaster(slug: string): ClassData {
  const lvl = (cs: Record<string, string>) => ({ proficiency_bonus: 2, features: [], class_specific: cs })
  return {
    slug, name: slug, hit_die: 'd8',
    levels: {
      '1': lvl({ '1st': '2', 'Cantrips Known': '2', 'Spells Known': '4' }),
      '3': lvl({ '1st': '4', '2nd': '3', '3rd': '2', 'Cantrips Known': '2', 'Spells Known': '6' }),
      '5': lvl({ '1st': '4', '2nd': '3', '3rd': '2', 'Cantrips Known': '3', 'Spells Known': '8' }),
    },
  } as unknown as ClassData
}

function preparedCaster(slug: string, levels: Record<string, Record<string, string>>): ClassData {
  const lvl = (class_specific: Record<string, string>) => ({
    proficiency_bonus: 2,
    features: [],
    class_specific,
  })
  return {
    slug,
    name: slug,
    hit_die: 'd10',
    levels: Object.fromEntries(Object.entries(levels).map(([level, class_specific]) => [level, lvl(class_specific)])),
  } as unknown as ClassData
}

function rangerKnownCaster(): ClassData {
  return preparedCaster('ranger', {
    '1': { 'Spells Known': '-', '1st': '-' },
    '2': { 'Spells Known': '2', '1st': '2' },
    '3': { 'Spells Known': '3', '1st': '3' },
  })
}

function subclassCasting(
  classSlug: string,
  subclassSlug: string,
  spellcasting: NonNullable<SubclassData['spellcasting']>,
): SubclassData {
  return {
    name: `${classSlug}: ${subclassSlug}`,
    classSlug,
    subclassSlug,
    key: `${classSlug}:${subclassSlug}`,
    choiceLevel: spellcasting.unlockLevel,
    description: '',
    features: {},
    spellcasting,
  }
}

const eldritchKnight = subclassCasting('fighter', 'eldritch-knight', {
  kind: 'standard', unlockLevel: 3, spellListClass: 'wizard', ability: 'Intelligence',
  multiclassContribution: 'third',
  slotsByLevel: { '3': { '1st': 2 }, '4': { '1st': 3 }, '7': { '1st': 4, '2nd': 2 }, '10': { '1st': 4, '2nd': 3 } },
  spellsKnownByLevel: { '3': 3, '4': 4, '7': 5, '10': 7 },
  cantripsKnownByLevel: { '3': 2, '10': 3 },
})

const arcaneTrickster = subclassCasting('rogue', 'arcane-trickster', {
  kind: 'standard', unlockLevel: 3, spellListClass: 'wizard', ability: 'Intelligence',
  multiclassContribution: 'third',
  slotsByLevel: { '3': { '1st': 2 }, '7': { '1st': 4, '2nd': 2 }, '10': { '1st': 4, '2nd': 3 } },
  spellsKnownByLevel: { '3': 3, '7': 5, '10': 7 },
  cantripsKnownByLevel: { '3': 3, '10': 4 },
})

const profaneSoul = subclassCasting('blood-hunter', 'profane-soul', {
  kind: 'pact', unlockLevel: 3, spellListClass: 'warlock', ability: 'Hemocraft',
  slotsByLevel: { '3': { '1st': 1 }, '5': { '1st': 2 }, '7': { '2nd': 2 }, '11': { '3rd': 2 } },
  spellsKnownByLevel: { '3': 2, '5': 3, '7': 4, '11': 5 },
  cantripsKnownByLevel: { '3': 2, '10': 3 },
})

function nonCaster(slug: string): ClassData {
  return {
    slug, name: slug, hit_die: 'd10',
    levels: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i + 1), {
      proficiency_bonus: 2, features: [], class_specific: {},
    }])),
  } as unknown as ClassData
}

describe('configured subclass spellcasting (step 05)', () => {
  it('unlocks Eldritch Knight and Arcane Trickster with wizard access and progression', () => {
    const fighter = nonCaster('fighter')
    const rogue = nonCaster('rogue')
    expect(getSpellcastingInfo(fighter, 2, eldritchKnight).profile).toEqual({ kind: 'none' })
    expect(getSpellcastingInfo(fighter, 3, eldritchKnight)).toMatchObject({
      casterKind: 'known', spellsKnown: 3, cantripsKnown: 2,
      spellListClass: 'wizard', castingAbility: 'Intelligence',
      profile: { kind: 'slots', slotsByLevel: { 1: 2 } },
    })
    expect(getSpellcastingInfo(rogue, 10, arcaneTrickster)).toMatchObject({
      casterKind: 'known', spellsKnown: 7, cantripsKnown: 4,
      profile: { kind: 'slots', slotsByLevel: { 1: 4, 2: 3 } },
    })
  })

  it('uses Profane Soul pact progression, list, and level-down unlock boundary', () => {
    const bloodHunter = nonCaster('blood-hunter')
    expect(getSpellcastingInfo(bloodHunter, 2, profaneSoul).profile).toEqual({ kind: 'none' })
    expect(getSpellcastingInfo(bloodHunter, 11, profaneSoul)).toMatchObject({
      casterKind: 'pact', spellsKnown: 5, cantripsKnown: 3,
      spellListClass: 'warlock', castingAbility: 'Hemocraft',
      profile: { kind: 'pact', slotCount: 2, slotLevel: 3 },
    })
    expect(getSpellsKnownIncrease(bloodHunter, 2, 3, undefined, undefined, profaneSoul))
      .toEqual({ spells: 2, cantrips: 2 })
    expect(getSpellsKnownIncrease(bloodHunter, 3, 5, undefined, profaneSoul, profaneSoul))
      .toEqual({ spells: 1, cantrips: 0 })
  })

  it('adds one-third subclass levels to standard multiclass slots and keeps pact pools separate', () => {
    const fighter = nonCaster('fighter')
    const bloodHunter = nonCaster('blood-hunter')
    const wizard = knownCaster('wizard')
    const classData = { fighter, 'blood-hunter': bloodHunter, wizard }
    const subclasses = {
      'fighter:eldritch-knight': eldritchKnight,
      'blood-hunter:profane-soul': profaneSoul,
    }
    const ekWithWizard = getSpellSlotProfile(
      [{ classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 7 }, { classSlug: 'wizard', subclassSlug: null, level: 3 }],
      classData,
      subclasses,
    )
    expect(ekWithWizard).toMatchObject({ kind: 'slots', slotsByLevel: { 1: 4, 2: 3, 3: 2 } })

    const profaneWithWizard = getSpellSlotProfile(
      [{ classSlug: 'blood-hunter', subclassSlug: 'profane-soul', level: 7 }, { classSlug: 'wizard', subclassSlug: null, level: 3 }],
      classData,
      subclasses,
    )
    expect(profaneWithWizard).toMatchObject({
      kind: 'slots+pact', slotsByLevel: { 1: 4, 2: 3, 3: 2 }, pactSlotCount: 2, pactSlotLevel: 2,
    })

    const belowUnlock = getSpellSlotProfile(
      [{ classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 2 }, { classSlug: 'wizard', subclassSlug: null, level: 3 }],
      classData,
      subclasses,
    )
    expect(belowUnlock).toMatchObject({ kind: 'slots', slotsByLevel: { 1: 4, 2: 3, 3: 2 } })
  })
})

describe('spell source provenance (step 06)', () => {
  it('resolves Hemocraft to the higher INT/WIS ability and keeps class/subclass keys stable', () => {
    expect(resolveCastingAbility('Hemocraft', { str: 10, dex: 10, con: 10, int: 12, wis: 16, cha: 10 })).toBe('wis')
    expect(resolveCastingAbility('Hemocraft', { str: 10, dex: 10, con: 10, int: 18, wis: 16, cha: 10 })).toBe('int')
    expect(resolveCastingAbility('Intelligence')).toBe('int')
    expect(spellSourceKey({ classSlug: 'fighter', subclassSlug: 'eldritch-knight' })).toBe('fighter:eldritch-knight')
  })

  it('offers every active caster but filters compatible spell lists without losing subclass identity', () => {
    const fighter = nonCaster('fighter')
    const wizard = { ...knownCaster('wizard'), spellcasting: { ability: 'Intelligence', description: '' } } as ClassData
    const classes = [
      { classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 7 },
      { classSlug: 'wizard', subclassSlug: null, level: 3 },
    ]
    const choices = getSpellSourceChoices(classes, { fighter, wizard }, {
      'fighter:eldritch-knight': eldritchKnight,
    })
    expect(choices.map(choice => choice.key)).toEqual(['fighter:eldritch-knight', 'wizard:'])
    expect(getSpellSourceChoicesForSpell({ classes: ['wizard'] }, choices).map(choice => choice.key))
      .toEqual(['fighter:eldritch-knight', 'wizard:'])
    expect(getSpellSourceChoicesForSpell({ classes: ['cleric'] }, choices)).toEqual(choices)
  })

  it('clears a source that was removed or fell below a subclass unlock while retaining the spell', () => {
    const fighter = nonCaster('fighter')
    const wizard = { ...knownCaster('wizard'), spellcasting: { ability: 'Intelligence', description: '' } } as ClassData
    const classes = [
      { classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 7 },
      { classSlug: 'wizard', subclassSlug: null, level: 3 },
    ]
    const spells = [
      { slug: 'shield', prepared: false, source: { classSlug: 'fighter', subclassSlug: 'eldritch-knight' } },
      { slug: 'fireball', prepared: false, source: { classSlug: 'wizard', subclassSlug: null } },
    ]
    const afterRemoval = reconcileSpellSources(
      spells,
      [{ classSlug: 'wizard', subclassSlug: null, level: 3 }],
      { wizard },
      {},
    )
    expect(afterRemoval).toEqual([
      { slug: 'shield', prepared: false },
      spells[1],
    ])

    const belowUnlock = reconcileSpellSources(
      spells,
      [{ classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 2 }, { classSlug: 'wizard', subclassSlug: null, level: 3 }],
      { fighter, wizard },
      { 'fighter:eldritch-knight': eldritchKnight },
    )
    expect(belowUnlock[0].source).toBeUndefined()
  })
})

describe('per-class sheet picker limits (step 07)', () => {
  it('keeps known counts on the owning class while prepared limits use that class level', () => {
    const bard = knownCaster('bard')
    const cleric = preparedCaster('cleric', {
      '1': { '1st': '2', 'Cantrips Known': '3' },
      '5': { '1st': '4', '2nd': '3', '3rd': '2', 'Cantrips Known': '4' },
    })
    const classes = [
      { classSlug: 'bard', subclassSlug: null, level: 5 },
      { classSlug: 'cleric', subclassSlug: null, level: 1 },
    ]
    const choices = getSpellSourceChoices(classes, { bard, cleric })
    expect(choices.map(choice => choice.key)).toEqual(['bard:', 'cleric:'])

    const bardChoice = choices[0]
    expect(getSpellPickerLimits(bardChoice.info, 'bard', 5, 4)).toEqual({
      cantripsKnown: 3,
      spellLimit: 8,
      spellLimitLabel: 'Known',
    })

    const clericChoice = choices[1]
    expect(getSpellPickerLimits(clericChoice.info, 'cleric', 1, 3)).toEqual({
      cantripsKnown: 3,
      spellLimit: 4,
      spellLimitLabel: 'Prepared',
    })
  })

  it('uses a spellcasting subclass source and its own level for picker limits', () => {
    const fighter = nonCaster('fighter')
    const classes = [{ classSlug: 'fighter', subclassSlug: 'eldritch-knight', level: 7 }]
    const choices = getSpellSourceChoices(classes, { fighter }, {
      'fighter:eldritch-knight': eldritchKnight,
    })
    expect(choices[0]).toMatchObject({
      key: 'fighter:eldritch-knight',
      spellListClass: 'wizard',
      info: { casterKind: 'known', spellsKnown: 5, cantripsKnown: 2 },
    })
    expect(getSpellPickerLimits(choices[0].info, 'fighter', 7, 2)).toEqual({
      cantripsKnown: 2,
      spellLimit: 5,
      spellLimitLabel: 'Known',
    })
  })
})

// BUG-94: when multiclassing INTO a new caster, the class isn't in character.classes yet,
// so LevelUpDialog must treat its OLD level as 0 — not the character's total level. These
// tests pin the numeric contract that the fix depends on: the old-level argument is what
// decides between "grant the level-1 spells" and "grant nothing".
describe('getSpellsKnownIncrease — multiclass-into-new-caster old level (BUG-94)', () => {
  const bard = knownCaster('bard')

  it('old level 0 (class not yet in classes[]) grants the full level-1 spells + cantrips', () => {
    // Fighter 5 adds Bard: the correct behaviour after the fix.
    expect(getSpellsKnownIncrease(bard, 0, 1)).toEqual({ spells: 4, cantrips: 2 })
  })

  it('old level = character TOTAL (the buggy fallback) zeroes the grant', () => {
    // The pre-fix path passed character.level (5) as the old level → max(0, 4−8)=0 spells,
    // max(0, 2−3)=0 cantrips → the picker never rendered and Bard 1 got nothing.
    expect(getSpellsKnownIncrease(bard, 5, 1)).toEqual({ spells: 0, cantrips: 0 })
  })

  it('an EXISTING class still uses its own current level (leveling Bard 1 → 2 is a normal delta)', () => {
    // Regression guard: the fix must not change single-class level-ups, where the class
    // IS in classes[] and its real current level is the correct old level.
    const knownAt2 = getSpellsKnownIncrease(bard, 1, 5) // 1 → 5: 8−4 spells, 3−2 cantrips
    expect(knownAt2).toEqual({ spells: 4, cantrips: 1 })
  })
})

describe('prepared-spell allowance at the class unlock', () => {
  it('grants Paladin 1 -> 2 the full allowance before applying later deltas', () => {
    const paladin = preparedCaster('paladin', {
      '1': { '1st': '-' },
      '2': { '1st': '2' },
      '3': { '1st': '3' },
      '4': { '1st': '3' },
    })

    expect(getSpellsKnownIncrease(paladin, 1, 2, 3)).toEqual({ spells: 4, cantrips: 0 })
    // Paladin preparation is CHA + floor(class level / 2): 4 at level 2,
    // then 5 at level 4, so only one additional pick is due at that level-up.
    expect(getSpellsKnownIncrease(paladin, 2, 4, 3)).toEqual({ spells: 1, cantrips: 0 })
  })

  it('grants a level-one Artificer its own half-caster allowance and cantrips', () => {
    const artificer = preparedCaster('artificer', {
      '1': { '1st': '2', 'Cantrips Known': '2' },
      '2': { '1st': '2', 'Cantrips Known': '2' },
    })

    // INT +3 + floor(1 / 2) = 3 prepared spells, plus two cantrips.
    expect(getSpellsKnownIncrease(artificer, 0, 1, 3)).toEqual({ spells: 3, cantrips: 2 })
  })

  it('uses the full-caster capacity delta after the first level', () => {
    const wizard = preparedCaster('wizard', {
      '1': { '1st': '2', 'Cantrips Known': '3' },
      '2': { '1st': '3', 'Cantrips Known': '3' },
    })

    // INT +3 + class level: 4 at level 1 -> 5 at level 2.
    expect(getSpellsKnownIncrease(wizard, 1, 2, 3)).toEqual({ spells: 1, cantrips: 0 })
  })
})

describe('known-spell allowance at the class unlock', () => {
  it('grants Ranger known spells at level 2 and later table deltas', () => {
    const ranger = rangerKnownCaster()

    expect(getSpellsKnownIncrease(ranger, 1, 2)).toEqual({ spells: 2, cantrips: 0 })
    expect(getSpellsKnownIncrease(ranger, 2, 3)).toEqual({ spells: 1, cantrips: 0 })
  })
})

describe('spell-slot pools', () => {
  it('uses the pact slot level as the storage key for a pure pact profile', () => {
    expect(getSpellSlotPools({ kind: 'pact', slotCount: 2, slotLevel: 3, cantripsKnown: 2 }))
      .toEqual([{ key: 3, castLevel: 3, total: 2, kind: 'pact' }])
  })

  it('uses the pact sentinel only for a mixed pact pool', () => {
    expect(getSpellSlotPools({
      kind: 'slots+pact',
      slotsByLevel: { 1: 3 },
      pactSlotCount: 2,
      pactSlotLevel: 2,
      cantripsKnown: 0,
    })).toEqual([
      { key: 1, castLevel: 1, total: 3, kind: 'standard' },
      { key: PACT_SLOT_KEY, castLevel: 2, total: 2, kind: 'pact' },
    ])
  })

  it('returns no pools for a non-caster', () => {
    expect(getSpellSlotPools({ kind: 'none' })).toEqual([])
  })

  it('normalizes legacy pure pact sentinel usage to the pact slot level', () => {
    expect(normalizeSpellSlotUsage(
      { kind: 'pact', slotCount: 2, slotLevel: 3, cantripsKnown: 2 },
      { [PACT_SLOT_KEY]: 1 },
    )).toEqual({ 3: 1 })
  })

  it('keeps a current pure pact value when legacy sentinel usage also exists', () => {
    expect(normalizeSpellSlotUsage(
      { kind: 'pact', slotCount: 2, slotLevel: 3, cantripsKnown: 2 },
      { 3: 2, [PACT_SLOT_KEY]: 1 },
    )).toEqual({ 3: 2 })
  })

  it('carries standard usage through a capacity decrease and undo', () => {
    const level3 = { kind: 'slots', slotsByLevel: { 1: 4 }, cantripsKnown: 0 } as const
    const level2 = { kind: 'slots', slotsByLevel: { 1: 3 }, cantripsKnown: 0 } as const
    const down = reconcileSpellSlotUsage(level3, level2, { 1: 4 })
    expect(down[1]).toBe(4)
    const up = reconcileSpellSlotUsage(level2, level3, down)
    expect(up[1]).toBe(4)
  })

  it('moves pact usage between pure and mixed storage keys without losing standard usage', () => {
    const pure = { kind: 'pact', slotCount: 2, slotLevel: 1, cantripsKnown: 2 } as const
    const mixed = {
      kind: 'slots+pact', slotsByLevel: { 1: 4 }, pactSlotCount: 2, pactSlotLevel: 1, cantripsKnown: 0,
    } as const
    const toMixed = reconcileSpellSlotUsage(pure, mixed, { 1: 1 })
    expect(toMixed[1]).toBeUndefined()
    expect(toMixed[PACT_SLOT_KEY]).toBe(1)
    const spentStandard = { ...toMixed, 1: 3 }
    const toPure = reconcileSpellSlotUsage(mixed, pure, spentStandard)
    expect(toPure[1]).toBe(1)
    const backToMixed = reconcileSpellSlotUsage(pure, mixed, toPure)
    expect(backToMixed[1]).toBe(3)
    expect(backToMixed[PACT_SLOT_KEY]).toBe(1)
  })

  it('moves a pure pact counter when its tier changes and restores it on undo', () => {
    const tier1 = { kind: 'pact', slotCount: 2, slotLevel: 1, cantripsKnown: 2 } as const
    const tier2 = { kind: 'pact', slotCount: 2, slotLevel: 2, cantripsKnown: 2 } as const
    const up = reconcileSpellSlotUsage(tier1, tier2, { 1: 2 })
    expect(up[2]).toBe(2)
    expect(up[1]).toBeUndefined()
    const down = reconcileSpellSlotUsage(tier2, tier1, up)
    expect(down[1]).toBe(2)
  })
})
