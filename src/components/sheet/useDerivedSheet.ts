import { useMemo } from 'react'
import { deriveCharacterStats } from '@/lib/characterStats'
import { mergeCustomEquipment, mergeCustomFeats, resolveRace } from '@/lib/customContent'
import { getSpellSlotProfile, getSpellcastingInfoForClassEntry } from '@/lib/spellcasting'
import type { CasterKind, SpellcastingProfile } from '@/lib/spellcasting'
import { parseHitDie, slugToTitle, backgroundGrantedSkills } from '@/lib/characterSetup'
import type { SetupData } from '@/lib/data'
import type { ClassData, EquipmentData, FeatData } from '@/types/data'
import type { Character, SkillName } from '@/types/character'

export interface SheetReferenceData {
  setupData: SetupData | null
  equipmentCatalog: EquipmentData | null
  featData: Record<string, FeatData> | null
}

export interface DerivedSheet {
  classRecord: ClassData | null
  classRecords: (ClassData | null)[]
  derived: ReturnType<typeof deriveCharacterStats>
  backgroundSkills: SkillName[]
  primaryClassLevel: number
  multiclassSlotProfile: SpellcastingProfile | null
  multiclassCasterKind: CasterKind | undefined
  classHitDice:
    | { classSlug: string; className: string; hitDie: number; level: number }[]
    | undefined
}

/**
 * The single source of every render-time character stat — extracted from
 * CharacterPage so the owner sheet and the campaign (DM) sheet derive identically
 * and can never drift. Pass the loaded reference data (null while loading); the
 * hook is resilient to nulls. See codebase-invariants INV-1/INV-2.
 */
export function useDerivedSheet(character: Character, data: SheetReferenceData): DerivedSheet {
  const { setupData, equipmentCatalog, featData } = data

  const classRecord = character.class ? (setupData?.classes[character.class] ?? null) : null
  // Custom-first so a homebrew/edited race (character.customRaces) drives ASI/speed
  const raceData = resolveRace(character.race, setupData?.races, character.customRaces)

  const classRecords = useMemo(() => (
    character.classes?.length
      ? character.classes.map(c => setupData?.classes[c.classSlug] ?? null)
      : [classRecord]
  ), [character.classes, setupData, classRecord])

  // Fold per-character homebrew defs into the catalogs so custom-armor AC and
  // custom-weapon/feat effects derive through the same path as built-ins (INV-1).
  const mergedCatalog = useMemo(
    () => mergeCustomEquipment(equipmentCatalog, character),
    [equipmentCatalog, character.customWeapons, character.customArmor, character.customItems, character.customTools],
  )
  const mergedFeatData = useMemo(
    () => mergeCustomFeats(featData, character.customFeats),
    [featData, character.customFeats],
  )

  const derived = useMemo(
    () => deriveCharacterStats(character, {
      classes: classRecords, race: raceData, catalog: mergedCatalog, featData: mergedFeatData,
      subclasses: setupData?.subclasses ?? null,
      classFeatures: setupData?.classFeatures ?? null,
      classFeatureEffects: setupData?.classFeatureEffects ?? null,
    }),
    [character, classRecords, raceData, mergedCatalog, mergedFeatData, setupData],
  )

  const backgroundSkills = useMemo((): SkillName[] => (
    backgroundGrantedSkills(
      setupData?.backgrounds[character.background]?.skill_proficiencies ?? [],
      character.skillProficiencies,
    )
  ), [setupData, character.background, character.skillProficiencies])

  const primaryClassLevel = character.classes?.length
    ? (character.classes[0]?.level ?? character.level)
    : character.level

  const multiclassSlotProfile = character.classes?.length > 1 && setupData
    ? getSpellSlotProfile(character.classes, setupData.classes, setupData.subclasses)
    : null

  const multiclassCasterKind = useMemo((): CasterKind | undefined => {
    if (!multiclassSlotProfile || !setupData || !character.classes?.length) return undefined
    for (const c of character.classes) {
      if (getSpellcastingInfoForClassEntry(c, setupData.classes, setupData.subclasses).casterKind === 'prepared') return 'prepared'
    }
    return undefined
  }, [multiclassSlotProfile, setupData, character.classes])

  const classHitDice = character.classes?.length > 1
    ? character.classes.map(c => ({
        classSlug: c.classSlug,
        className: slugToTitle(c.classSlug),
        hitDie: setupData?.classes[c.classSlug]
          ? parseHitDie(setupData.classes[c.classSlug].hit_die)
          : derived.hitDiceType,
        level: c.level,
      }))
    : undefined

  return {
    classRecord,
    classRecords,
    derived,
    backgroundSkills,
    primaryClassLevel,
    multiclassSlotProfile,
    multiclassCasterKind,
    classHitDice,
  }
}
