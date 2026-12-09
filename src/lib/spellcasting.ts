import type { ClassData, ClassLevel, SubclassData, SubclassSpellcasting } from '@/types/data'
import type { Abilities, CharacterSpell, ClassEntry, SpellSource } from '@/types/character'
import type { SpellData } from '@/types/data'

export type SpellLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9

// Spell slots are normally keyed by their cast level, except that a pact pool
// uses PACT_SLOT_KEY while it coexists with standard slots.  Keep a small,
// internal identity history alongside the numeric counters so a standard
// level-1 pool and a pure pact level-1 pool never overwrite one another while
// a character is moved between pure and mixed profiles.  The property is
// optional and ignored by all renderers, so existing records remain valid.
export type SpellSlotUsage = Partial<Record<number, number>> & {
  __poolHistory?: Record<string, number>
}

// Sentinel key for the warlock pact-slot pool in spellSlotsUsed when it coexists
// with standard slots (slots+pact). Negative so it never collides with a real
// spell level. Pure-warlock characters key pact usage by its actual slot level.
export const PACT_SLOT_KEY = -1

export type SpellSlotPoolKey = SpellLevel | typeof PACT_SLOT_KEY

export interface SpellSlotPool {
  key: SpellSlotPoolKey
  castLevel: SpellLevel
  total: number
  kind: 'standard' | 'pact'
}

export type SpellcastingProfile =
  | { kind: 'none' }
  | { kind: 'slots'; slotsByLevel: Partial<Record<SpellLevel, number>>; cantripsKnown: number }
  | { kind: 'pact'; slotCount: number; slotLevel: SpellLevel; cantripsKnown: number }
  // Multiclass warlock + another caster: standard slots AND a separate pact pool
  | {
      kind: 'slots+pact'
      slotsByLevel: Partial<Record<SpellLevel, number>>
      pactSlotCount: number
      pactSlotLevel: SpellLevel
      cantripsKnown: number
    }

export function getSpellSlotPools(profile: SpellcastingProfile): SpellSlotPool[] {
  if (profile.kind === 'none') return []

  if (profile.kind === 'pact') {
    return [{
      key: profile.slotLevel,
      castLevel: profile.slotLevel,
      total: profile.slotCount,
      kind: 'pact',
    }]
  }

  const standardPools = Object.entries(profile.slotsByLevel).map(([key, total]) => {
    const level = Number(key) as SpellLevel
    return { key: level, castLevel: level, total: total!, kind: 'standard' as const }
  })

  if (profile.kind === 'slots') return standardPools

  return [...standardPools, {
    key: PACT_SLOT_KEY,
    castLevel: profile.pactSlotLevel,
    total: profile.pactSlotCount,
    kind: 'pact',
  }]
}

// Combat previously stored pure-warlock pact use under PACT_SLOT_KEY. Preserve
// that spend for display, then move it to the actual pact slot level on a write.
export function normalizeSpellSlotUsage(
  profile: SpellcastingProfile,
  used: SpellSlotUsage,
): SpellSlotUsage {
  if (profile.kind !== 'pact' || used[PACT_SLOT_KEY] === undefined) return used

  const normalized = { ...used }
  delete normalized[PACT_SLOT_KEY]
  if (normalized[profile.slotLevel] === undefined) {
    normalized[profile.slotLevel] = used[PACT_SLOT_KEY]
  }
  return normalized
}

function poolIdentity(pool: SpellSlotPool): string {
  return `${pool.kind}:${pool.castLevel}`
}

function spentValue(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}

/**
 * Reconcile slot usage when a character's class levels/profile changes.
 *
 * Usage follows a pool's kind and cast level, not its storage key.  This is
 * important for pact magic: a pure warlock stores pact use at its cast level,
 * while a multiclass warlock stores it at PACT_SLOT_KEY.  Counters are retained
 * in the private history when a pool temporarily disappears or changes tier;
 * undoing a level change therefore cannot silently refund a spent slot.  A
 * long-rest/recovery action still clears the whole usage object as before.
 */
export function reconcileSpellSlotUsage(
  oldProfile: SpellcastingProfile,
  newProfile: SpellcastingProfile,
  used: SpellSlotUsage,
): SpellSlotUsage {
  const normalized = normalizeSpellSlotUsage(oldProfile, used)
  const history: Record<string, number> = {
    ...((normalized as SpellSlotUsage).__poolHistory ?? {}),
  }
  const oldPools = getSpellSlotPools(oldProfile)
  const oldKeys = new Set(oldPools.map(pool => pool.key))

  // Current visible counters are authoritative for pools that still exist.
  // This lets an explicit pip restore to zero clear an older historical spend.
  for (const pool of oldPools) {
    history[poolIdentity(pool)] = spentValue(normalized[pool.key])
  }

  const result: SpellSlotUsage = { ...normalized }
  delete result.__poolHistory
  // Numeric keys are rebuilt for the new profile below.  The history retains
  // the counters for pools that are absent in this transition.
  for (const key of oldKeys) delete result[key]

  const newPools = getSpellSlotPools(newProfile)
  const oldPact = oldPools.find(pool => pool.kind === 'pact')
  const newPact = newPools.find(pool => pool.kind === 'pact')
  for (const pool of newPools) {
    const identity = poolIdentity(pool)
    const hasHistory = Object.prototype.hasOwnProperty.call(history, identity)
    const pactTierChanged = pool.kind === 'pact' && oldPact && newPact
      && oldPact.castLevel !== newPact.castLevel
    // If the same numeric key belonged to a different old pool (the common
    // standard-level/pact-level-1 collision), never let that stale value leak
    // into the new pool.  Unknown keys are still accepted for legacy records.
    let candidate = history[identity] ?? 0
    if (!hasHistory) {
      if (pactTierChanged) candidate = history[poolIdentity(oldPact!)] ?? 0
      else if (!oldKeys.has(pool.key)) candidate = spentValue(normalized[pool.key])
    }
    if (candidate > 0) result[pool.key] = candidate
  }

  result.__poolHistory = history
  return result
}

/** Resolve the same effective profile used by the sheet's spell surfaces. */
export function getSpellSlotProfile(
  classes: ClassEntry[],
  classData: Record<string, ClassData>,
  subclassData: Record<string, SubclassData> = {},
): SpellcastingProfile {
  if (classes.length === 0) return { kind: 'none' }
  if (classes.length === 1) {
    const entry = classes[0]
    const subclass = entry.subclassSlug
      ? subclassData[`${entry.classSlug}:${entry.subclassSlug}`]
      : undefined
    return parseClassSlots(classData[entry.classSlug], entry.level, subclass)
  }
  return computeMulticlassSlots(classes, classData, subclassData) ?? { kind: 'none' }
}

// "Known" casters: bard, ranger, sorcerer, warlock — have explicit Spells Known count
// "Prepared" casters: wizard, cleric, druid, paladin — prepare from full list, no fixed count
export type CasterKind = 'none' | 'known' | 'prepared' | 'pact'

export interface SpellcastingInfo {
  profile: SpellcastingProfile
  casterKind: CasterKind
  spellsKnown: number      // for known casters; 0 for prepared/pact
  cantripsKnown: number
  /** Catalog class whose spell list the caster uses (wizard/warlock/etc.). */
  spellListClass?: string
  /** Catalog spelling of the casting ability; provenance work may normalize it. */
  castingAbility?: string
  /** Owning class level at which this caster becomes active. */
  unlockLevel?: number
}

/** Return the stable key used by persisted spell provenance and derived stats. */
export function spellSourceKey(source: SpellSource): string {
  return `${source.classSlug}:${source.subclassSlug ?? ''}`
}

/** Build a persisted source identity from a class entry. */
export function spellSourceForClassEntry(entry: ClassEntry): SpellSource {
  return { classSlug: entry.classSlug, subclassSlug: entry.subclassSlug ?? null }
}

/**
 * Resolve a catalog ability name to the short ability key used by the sheet.
 * Profane Soul writes "Hemocraft" in the catalog, whose rules use the higher
 * of INT/WIS; that choice is made here so every roll surface agrees.
 */
export function resolveCastingAbility(
  ability: string | undefined,
  abilities?: Abilities,
): keyof Abilities | undefined {
  const normalized = ability?.trim().toLowerCase()
  if (!normalized) return undefined
  if (normalized === 'hemocraft') {
    if (!abilities) return 'int'
    return abilities.int >= abilities.wis ? 'int' : 'wis'
  }
  const map: Record<string, keyof Abilities> = {
    strength: 'str', str: 'str',
    dexterity: 'dex', dex: 'dex',
    constitution: 'con', con: 'con',
    intelligence: 'int', int: 'int',
    wisdom: 'wis', wis: 'wis',
    charisma: 'cha', cha: 'cha',
  }
  return map[normalized]
}

export interface SpellSourceChoice {
  key: string
  source: SpellSource
  className: string
  subclassName?: string
  spellListClass?: string
  info: SpellcastingInfo
}

/**
 * Enumerate the selected class entries that currently grant spellcasting.
 * Sources are keyed by class + subclass so a martial spellcasting subclass is
 * never confused with the class's ordinary (non-casting) profile.
 */
export function getSpellSourceChoices(
  classes: ClassEntry[],
  classData: Record<string, ClassData>,
  subclassData: Record<string, SubclassData> = {},
): SpellSourceChoice[] {
  const choices: SpellSourceChoice[] = []
  const seen = new Set<string>()
  for (const entry of classes) {
    const cls = classData[entry.classSlug]
    if (!cls) continue
    const subclass = entry.subclassSlug
      ? subclassData[`${entry.classSlug}:${entry.subclassSlug}`]
      : undefined
    const info = getSpellcastingInfo(cls, entry.level, subclass)
    if (info.casterKind === 'none') continue
    const source = spellSourceForClassEntry(entry)
    const key = spellSourceKey(source)
    if (seen.has(key)) continue
    seen.add(key)
    choices.push({
      key,
      source,
      className: cls.name,
      ...(subclass?.name ? { subclassName: subclass.name } : {}),
      spellListClass: info.spellListClass,
      info,
    })
  }
  return choices
}

/**
 * Limit source choices to classes whose spell list contains a catalog spell.
 * A manual/homebrew or legacy spell without a matching list remains castable
 * by any available caster, so the full source set is retained as fallback.
 */
export function getSpellSourceChoicesForSpell(
  spell: Pick<SpellData, 'classes'> | undefined,
  choices: SpellSourceChoice[],
): SpellSourceChoice[] {
  if (!spell?.classes?.length) return choices
  const matching = choices.filter(choice =>
    spell.classes.includes(choice.spellListClass ?? choice.source.classSlug),
  )
  return matching.length > 0 ? matching : choices
}

/** Resolve a persisted source, tolerating legacy entries that omitted subclass. */
export function findSpellSourceChoice(
  source: SpellSource | undefined,
  choices: SpellSourceChoice[],
): SpellSourceChoice | undefined {
  if (!source) return undefined
  return choices.find(choice =>
    choice.source.classSlug === source.classSlug
      && (source.subclassSlug === undefined
        || (choice.source.subclassSlug ?? null) === (source.subclassSlug ?? null)),
  )
}

/**
 * Clear provenance that no longer names an active caster after a class or
 * subclass change.  The spell itself is intentionally retained: it may be a
 * homebrew/item grant or may still be supplied by another caster.  Leaving the
 * source unset lets the spell surfaces present their normal explicit picker
 * when more than one remaining source is plausible.
 */
export function reconcileSpellSources(
  spells: CharacterSpell[],
  classes: ClassEntry[],
  classData: Record<string, ClassData>,
  subclassData: Record<string, SubclassData> = {},
): CharacterSpell[] {
  const choices = getSpellSourceChoices(classes, classData, subclassData)
  const activeKeys = new Set(choices.map(choice => choice.key))
  return spells.map(spell => {
    if (!spell.source) return spell
    const key = spellSourceKey(spell.source)
    const sourceStillActive = activeKeys.has(key)
      || (spell.source.subclassSlug === undefined
        && choices.some(choice => choice.source.classSlug === spell.source!.classSlug))
    return sourceStillActive ? spell : { ...spell, source: undefined }
  })
}

const SLOT_KEYS: Array<[string, SpellLevel]> = [
  ['1st', 1], ['2nd', 2], ['3rd', 3], ['4th', 4], ['5th', 5],
  ['6th', 6], ['7th', 7], ['8th', 8], ['9th', 9],
]

const ORDINAL_TO_LEVEL: Record<string, SpellLevel> = {
  '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5,
  '6th': 6, '7th': 7, '8th': 8, '9th': 9,
}

function getEntry(cls: ClassData, level: number): ClassLevel | undefined {
  // Level 0 = no levels in this class → no entry (BUG-94). Previously clamped up to 1,
  // which made a class you haven't taken look like a 1st-level caster and defeated the
  // multiclass "old level 0 → grant the new class's level-1 spells" computation below.
  // Levels above 20 still clamp to the 20th-level row (defensive; characters cap at 20).
  if (level < 1) return undefined
  return cls.levels?.[String(Math.min(level, 20))]
}

function latestProgressionValue<T>(rows: Record<string, T> | undefined, level: number): T | undefined {
  if (!rows) return undefined
  const eligible = Object.keys(rows)
    .map(Number)
    .filter(n => Number.isFinite(n) && n <= level)
    .sort((a, b) => b - a)
  return eligible.length > 0 ? rows[String(eligible[0])] : undefined
}

function subclassRules(subclass: SubclassData | undefined, classSlug: string): SubclassSpellcasting | undefined {
  if (!subclass || subclass.classSlug !== classSlug) return undefined
  const rules = subclass.spellcasting
  if (!rules || !Number.isFinite(rules.unlockLevel) || rules.unlockLevel < 1) return undefined
  return rules
}

function parseSubclassSlots(rules: SubclassSpellcasting, level: number): SpellcastingProfile | null {
  if (level < rules.unlockLevel) return null
  const slots = latestProgressionValue(rules.slotsByLevel, level)
  if (!slots) return null

  const slotsByLevel: Partial<Record<SpellLevel, number>> = {}
  for (const [key, value] of Object.entries(slots)) {
    const slotLevel = ORDINAL_TO_LEVEL[key]
    if (slotLevel && Number.isFinite(value) && value > 0) slotsByLevel[slotLevel] = value
  }
  if (rules.kind === 'standard') {
    return Object.keys(slotsByLevel).length > 0
      ? { kind: 'slots', slotsByLevel, cantripsKnown: latestProgressionValue(rules.cantripsKnownByLevel, level) ?? 0 }
      : null
  }

  const pactSlot = Object.entries(slotsByLevel).sort(([a], [b]) => Number(a) - Number(b))[0]
  if (!pactSlot) return null
  return {
    kind: 'pact',
    slotLevel: Number(pactSlot[0]) as SpellLevel,
    slotCount: pactSlot[1],
    cantripsKnown: latestProgressionValue(rules.cantripsKnownByLevel, level) ?? 0,
  }
}

function getSubclassInfo(
  cls: ClassData,
  level: number,
  subclass: SubclassData | undefined,
): SpellcastingInfo | null {
  const rules = subclassRules(subclass, cls.slug)
  if (!rules) return null
  const profile = parseSubclassSlots(rules, level)
  if (!profile) return null
  return {
    profile,
    casterKind: rules.kind === 'pact' ? 'pact' : 'known',
    spellsKnown: latestProgressionValue(rules.spellsKnownByLevel, level) ?? 0,
    cantripsKnown: latestProgressionValue(rules.cantripsKnownByLevel, level) ?? 0,
    spellListClass: rules.spellListClass,
    castingAbility: rules.ability,
    unlockLevel: rules.unlockLevel,
  }
}

export function parseClassSlots(
  cls: ClassData | undefined,
  level: number,
  subclass?: SubclassData,
): SpellcastingProfile {
  if (!cls?.levels) return { kind: 'none' }
  const subclassInfo = getSubclassInfo(cls, level, subclass)
  if (subclassInfo) return subclassInfo.profile
  const entry = getEntry(cls, level)
  if (!entry) return { kind: 'none' }
  // Some focused callers only provide a level's feature list. Treat a missing
  // class-specific block as a non-caster instead of making provenance derivation
  // crash while the full catalog is still loading.
  const cs = entry.class_specific ?? {}

  // Pact magic (Warlock)
  if ('Spell Slots' in cs && 'Slot Level' in cs) {
    const slotCount = parseInt(cs['Spell Slots'], 10) || 0
    const slotLevel = ORDINAL_TO_LEVEL[cs['Slot Level']] ?? 1
    const cantripsKnown = parseInt(cs['Cantrips Known'] ?? '0', 10)
    return { kind: 'pact', slotCount, slotLevel, cantripsKnown }
  }

  const slotsByLevel: Partial<Record<SpellLevel, number>> = {}
  let hasSlots = false
  for (const [key, lvl] of SLOT_KEYS) {
    const val = cs[key]
    if (val && val !== '-') {
      const n = parseInt(val, 10)
      if (n > 0) { slotsByLevel[lvl] = n; hasSlots = true }
    }
  }

  if (!hasSlots) return { kind: 'none' }
  const cantripsKnown = parseInt(cs['Cantrips Known'] ?? '0', 10)
  return { kind: 'slots', slotsByLevel, cantripsKnown }
}

export function getSpellcastingInfo(
  cls: ClassData | undefined,
  level: number,
  subclass?: SubclassData,
): SpellcastingInfo {
  if (!cls?.levels) {
    return { profile: { kind: 'none' }, casterKind: 'none', spellsKnown: 0, cantripsKnown: 0 }
  }
  const subclassInfo = getSubclassInfo(cls, level, subclass)
  if (subclassInfo) return subclassInfo
  const entry = getEntry(cls, level)
  if (!entry) {
    return { profile: { kind: 'none' }, casterKind: 'none', spellsKnown: 0, cantripsKnown: 0 }
  }
  const cs = entry.class_specific
  const profile = parseClassSlots(cls, level, subclass)

  if (profile.kind === 'none') {
    return { profile, casterKind: 'none', spellsKnown: 0, cantripsKnown: 0 }
  }

  const cantripsKnown = parseInt(cs['Cantrips Known'] ?? '0', 10)

  if (profile.kind === 'pact') {
    const spellsKnown = parseInt(cs['Spells Known'] ?? '0', 10)
    return {
      profile, casterKind: 'pact', spellsKnown, cantripsKnown,
      spellListClass: cls.slug, castingAbility: cls.spellcasting?.ability,
      unlockLevel: 1,
    }
  }

  // Slots: distinguish known vs prepared
  if ('Spells Known' in cs) {
    const spellsKnown = parseInt(cs['Spells Known'], 10) || 0
    return {
      profile, casterKind: 'known', spellsKnown, cantripsKnown,
      spellListClass: cls.slug, castingAbility: cls.spellcasting?.ability,
      unlockLevel: 1,
    }
  }

  // Has slots but no Spells Known → prepared caster
  return {
    profile, casterKind: 'prepared', spellsKnown: 0, cantripsKnown,
    spellListClass: cls.slug, castingAbility: cls.spellcasting?.ability,
    unlockLevel: 1,
  }
}

/** Resolve one character class entry, including its selected subclass. */
export function getSpellcastingInfoForClassEntry(
  entry: ClassEntry,
  classData: Record<string, ClassData>,
  subclassData: Record<string, SubclassData> = {},
): SpellcastingInfo {
  const subclass = entry.subclassSlug
    ? subclassData[`${entry.classSlug}:${entry.subclassSlug}`]
    : undefined
  return getSpellcastingInfo(classData[entry.classSlug], entry.level, subclass)
}

// ---------------------------------------------------------------------------
// Multiclass spell slot calculation (PHB multiclassing table)
// ---------------------------------------------------------------------------

// Slot counts indexed by effective caster level (1–20). Index 0 unused.
const MULTICLASS_SLOT_TABLE: ReadonlyArray<Partial<Record<SpellLevel, number>>> = [
  {},
  { 1: 2 },
  { 1: 3 },
  { 1: 4, 2: 2 },
  { 1: 4, 2: 3 },
  { 1: 4, 2: 3, 3: 2 },
  { 1: 4, 2: 3, 3: 3 },
  { 1: 4, 2: 3, 3: 3, 4: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 2 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 2, 6: 1, 7: 1, 8: 1, 9: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 1, 7: 1, 8: 1, 9: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 1, 8: 1, 9: 1 },
  { 1: 4, 2: 3, 3: 3, 4: 3, 5: 3, 6: 2, 7: 2, 8: 1, 9: 1 },
]

function casterLevelContributionForClass(
  classSlug: string,
  level: number,
): number {
  if (['bard', 'cleric', 'druid', 'sorcerer', 'wizard'].includes(classSlug)) return level
  if (classSlug === 'artificer') return Math.ceil(level / 2)
  if (['paladin', 'ranger'].includes(classSlug)) return Math.floor(level / 2)
  return 0  // non-casters and warlock (pact magic uses separate tracking)
}

const STANDARD_CASTER_SLUGS = ['bard', 'cleric', 'druid', 'sorcerer', 'wizard', 'artificer', 'paladin', 'ranger']

export function isSpellcasterClass(classSlug: string, subclass?: SubclassData): boolean {
  return STANDARD_CASTER_SLUGS.includes(classSlug)
    || classSlug === 'warlock'
    || !!subclassRules(subclass, classSlug)
}

export function isSpellcastingSubclass(subclass: SubclassData | undefined, classSlug?: string): boolean {
  return !!(subclass && (!classSlug || subclass.classSlug === classSlug) && subclass.spellcasting)
}

function subclassForEntry(
  entry: ClassEntry,
  subclassData: Record<string, SubclassData>,
): SubclassData | undefined {
  return entry.subclassSlug
    ? subclassData[`${entry.classSlug}:${entry.subclassSlug}`]
    : undefined
}

function classUsesSubclassCasting(
  entry: ClassEntry,
  subclassData: Record<string, SubclassData>,
): SubclassSpellcasting | undefined {
  const subclass = subclassForEntry(entry, subclassData)
  return subclassRules(subclass, entry.classSlug)
}

function casterLevelContribution(
  entry: ClassEntry,
  subclassData: Record<string, SubclassData>,
): number {
  const subclass = classUsesSubclassCasting(entry, subclassData)
  if (subclass && entry.level >= subclass.unlockLevel) {
    if (subclass.kind === 'pact') return 0
    if (subclass.multiclassContribution === 'full') return entry.level
    if (subclass.multiclassContribution === 'half') return Math.floor(entry.level / 2)
    // Eldritch Knight and Arcane Trickster use one-third their levels,
    // rounded down, when multiclass slot math is combined with another caster.
    return Math.floor(entry.level / 3)
  }
  return casterLevelContributionForClass(entry.classSlug, entry.level)
}

export function computeMulticlassSlots(
  classes: ClassEntry[],
  classData: Record<string, ClassData>,
  subclassData: Record<string, SubclassData> = {},
): SpellcastingProfile | null {
  if (classes.length <= 1) return null  // single class: use normal per-class logic

  // Standard (non-pact) spellcasting classes that actually have slots at their level.
  // A lone half-caster (e.g. Paladin 5) has slots from level 2, so it qualifies here.
  const standardCasters = classes.filter(
    c => parseClassSlots(classData[c.classSlug], c.level, subclassForEntry(c, subclassData)).kind === 'slots',
  )

  // Warlock pact magic is a separate pool, additive to standard slots (BUG-16)
  const pactSource = classes.find(c => {
    const profile = parseClassSlots(classData[c.classSlug], c.level, subclassForEntry(c, subclassData))
    return profile.kind === 'pact'
  })
  const pactProfile = pactSource
    ? parseClassSlots(classData[pactSource.classSlug], pactSource.level, subclassForEntry(pactSource, subclassData))
    : { kind: 'none' as const }
  const pact = pactProfile.kind === 'pact' ? pactProfile : null

  // Standard slots: a single caster uses its OWN class table (BUG-38 — the PHB
  // multiclass rounding only applies when combining ≥2 spellcasting classes);
  // two or more use the multiclass table keyed by summed effective caster level.
  let standardSlots: Partial<Record<SpellLevel, number>> | null = null
  if (standardCasters.length === 1) {
    const onlyEntry = standardCasters[0]
    const only = parseClassSlots(
      classData[onlyEntry.classSlug], onlyEntry.level, subclassForEntry(onlyEntry, subclassData),
    )
    if (only.kind === 'slots') standardSlots = only.slotsByLevel
  } else if (standardCasters.length >= 2) {
    const effectiveLevel = standardCasters.reduce(
      (sum, c) => sum + casterLevelContribution(c, subclassData), 0)
    const slots = MULTICLASS_SLOT_TABLE[Math.min(effectiveLevel, 20)]
    if (slots && Object.keys(slots).length > 0) standardSlots = slots as Partial<Record<SpellLevel, number>>
  }

  if (standardSlots && pact) {
    return {
      kind: 'slots+pact',
      slotsByLevel: standardSlots,
      pactSlotCount: pact.slotCount,
      pactSlotLevel: pact.slotLevel,
      cantripsKnown: 0,
    }
  }
  if (standardSlots) {
    return { kind: 'slots', slotsByLevel: standardSlots, cantripsKnown: 0 }
  }
  if (pact) {
    return { kind: 'pact', slotCount: pact.slotCount, slotLevel: pact.slotLevel, cantripsKnown: pact.cantripsKnown }
  }
  return null
}

// Half prepared casters prepare a number based on half their level (rounded down);
// full prepared casters use their full level.
const HALF_PREPARED_SLUGS = ['paladin', 'artificer']

// Among prepared casters, only the Wizard keeps a spellbook (knows many spells,
// prepares a subset → two layers: a spell list + a prepared toggle). Cleric,
// Druid, Paladin, and Artificer prepare directly from their whole class list, so
// their spell list IS their prepared list — one layer, no toggle.
export function isSpellbookCaster(classSlug: string): boolean {
  return classSlug === 'wizard'
}

// Prepared-caster preparation limit (PHB). Full casters (cleric, druid, wizard):
// ability mod + class level. Half casters (paladin, artificer): ability mod +
// floor(level / 2). Always at least 1.
export function getPreparedSpellCount(
  classSlug: string,
  classLevel: number,
  abilityMod: number,
): number {
  if (classLevel < 1) return 0  // 0 levels in this class → prepares nothing (BUG-94 multiclass baseline)
  const effLevel = HALF_PREPARED_SLUGS.includes(classSlug)
    ? Math.floor(classLevel / 2)
    : classLevel
  return Math.max(1, abilityMod + effLevel)
}

/**
 * The limits shown by the sheet picker for one originating caster.  This is
 * deliberately separate from the shared slot profile: multiclass slots govern
 * cast/upcast levels, while this class's own level and list govern learned or
 * prepared counts.
 */
export function getSpellPickerLimits(
  info: SpellcastingInfo,
  classSlug: string,
  classLevel: number,
  abilityMod: number,
): { cantripsKnown: number; spellLimit: number; spellLimitLabel: 'Known' | 'Prepared' } {
  const prepared = info.casterKind === 'prepared'
  return {
    cantripsKnown: info.cantripsKnown,
    spellLimit: prepared
      ? getPreparedSpellCount(info.spellListClass ?? classSlug, classLevel, abilityMod)
      : info.spellsKnown,
    spellLimitLabel: prepared ? 'Prepared' : 'Known',
  }
}

export function getSpellsKnownIncrease(
  cls: ClassData,
  oldLevel: number,
  newLevel: number,
  preparedAbilityMod?: number,  // pass for prepared casters to get the prep-limit delta
  oldSubclass?: SubclassData,
  newSubclass?: SubclassData,
): { spells: number; cantrips: number } {
  const oldInfo = getSpellcastingInfo(cls, oldLevel, oldSubclass)
  const newInfo = getSpellcastingInfo(cls, newLevel, newSubclass)

  let spellsDelta = 0
  if (newInfo.casterKind === 'known' || newInfo.casterKind === 'pact') {
    spellsDelta = Math.max(0, newInfo.spellsKnown - oldInfo.spellsKnown)
  } else if (newInfo.casterKind === 'prepared' && preparedAbilityMod !== undefined) {
    // A class can have a class-table row before it unlocks Spellcasting (for
    // example, Paladin 1).  Do not treat that pre-unlock level as having a
    // preparation allowance: when Paladin 1 reaches level 2 with CHA +3, the
    // first prompt is the full allowance of 4 spells, not 4 minus the
    // level-one fallback of 3.  Existing prepared casters still use the
    // capacity delta from their own class level.
    const oldPrepared = oldInfo.casterKind === 'prepared'
      ? getPreparedSpellCount(cls.slug, oldLevel, preparedAbilityMod)
      : 0
    spellsDelta = Math.max(0,
      getPreparedSpellCount(cls.slug, newLevel, preparedAbilityMod)
      - oldPrepared)
  }

  const cantripsDelta = Math.max(0, newInfo.cantripsKnown - oldInfo.cantripsKnown)

  return { spells: spellsDelta, cantrips: cantripsDelta }
}
