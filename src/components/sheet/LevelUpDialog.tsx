import { useEffect, useMemo, useState } from 'react'
import { buildLevelUpSpells } from '@/lib/levelUpSpells'
import { spellGrantKey } from '@/lib/spellInstances'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { SelectionList } from '@/components/SelectionList'
import { DetailPopup } from '@/components/DetailPopup'
import { StepperField } from './StepperField'
import { abilityModifier, proficiencyBonus, rollDie, SKILL_ABILITY_MAP } from '@/lib/dice'
import { parseHitDie, subclassToDetailItem, toggleAsiSelection, ABILITY_ORDER, ABILITY_SHORT, ABILITY_FULL_TO_SHORT } from '@/lib/characterSetup'
import { LEVEL_GROUP_ORDER, spellGroup, componentStr } from '@/lib/spells'
import { getSpellcastingInfo, getSpellsKnownIncrease, isSpellbookCaster, parseClassSlots } from '@/lib/spellcasting'
import {
  featHasChoiceAsi, featChoiceAsiOptions,
  meetsFeatPrerequisites, type FeatPrereqContext,
} from '@/lib/characterStats'
import { loadFeatsData, loadSpellsData } from '@/lib/data'
import { levelUpFeatureChoices, meetsFeatureOptionPrereqs, allSelectedOptionSlugs } from '@/lib/classFeatures'
import type { SpellLevel } from '@/lib/spellcasting'
import type { DieType } from '@/types/dice'
import type { ClassData, SpellData, FeatData, ClassFeatureData, FeatureOption, SubclassData } from '@/types/data'
import type { Abilities, AbilityName, SkillName, Character, NewCharacter } from '@/types/character'
import type { SelectionEntry } from '@/components/SelectionList'
import { cn } from '@/lib/utils'

interface Props {
  character: Character
  // Derived scores (base + racial + feat bonuses) — character.abilities holds base only
  effectiveAbilities: Abilities
  classRecord: ClassData
  newLevel: number       // new level for THIS class (used for feature/spell lookups)
  newTotalLevel?: number // new total character level (stored as character.level); defaults to newLevel
  subclasses?: Record<string, SubclassData>
  classFeatures?: ClassFeatureData | null  // selectable-feature groups (for new-pick prompts)
  open: boolean
  onClose: () => void
  onApply: (changes: Partial<NewCharacter>, subclassSlug: string | null) => Promise<boolean>
}

function featureOptionToDetail(opt: FeatureOption) {
  return {
    name: opt.name,
    subtitle: opt.prerequisites?.length ? `Prerequisite: ${opt.prerequisites.join(', ')}` : undefined,
    description: opt.description,
    sections: [],
  }
}


function Section({ title, children, accent }: { title: string; children: React.ReactNode; accent?: boolean }) {
  return (
    <div className="space-y-2">
      <p
        className="text-xs font-semibold uppercase tracking-wide"
        style={{ color: accent ? 'var(--color-accent-gold)' : undefined }}
      >
        {title}
      </p>
      {children}
    </div>
  )
}

export function LevelUpDialog({ character, effectiveAbilities, classRecord, newLevel, newTotalLevel, subclasses, classFeatures, open, onClose, onApply }: Props) {
  const storedLevel = newTotalLevel ?? newLevel
  const [allSpells, setAllSpells] = useState<Record<string, SpellData>>({})
  const [allFeats, setAllFeats] = useState<Record<string, FeatData>>({})
  const [hpAdd, setHpAdd] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [newSpells, setNewSpells] = useState<string[]>([])
  const [newCantrips, setNewCantrips] = useState<string[]>([])
  const [asiChoices, setAsiChoices] = useState<AbilityName[]>([])  // +1 to each chosen (max 2), or +2 to one
  const [asiMode, setAsiMode] = useState<'asi' | 'feat'>('asi')
  const [chosenFeat, setChosenFeat] = useState<string | null>(null)
  const [featAsiChoice, setFeatAsiChoice] = useState<AbilityName | null>(null)
  const [featSkillChoices, setFeatSkillChoices] = useState<SkillName[]>([])
  const [featExpertiseChoice, setFeatExpertiseChoice] = useState<SkillName | null>(null)
  const [featPickerOpen, setFeatPickerOpen] = useState(false)
  const [featDetailOpen, setFeatDetailOpen] = useState(false)
  const [spellBrowseAll, setSpellBrowseAll] = useState(false)
  const [spellPickerOpen, setSpellPickerOpen] = useState(false)
  const [cantripPickerOpen, setCantripPickerOpen] = useState(false)
  const [chosenSubclass, setChosenSubclass] = useState<string | null>(null)
  const [subclassPickerOpen, setSubclassPickerOpen] = useState(false)
  // Newly chosen feature options this level-up, keyed by group key
  const [featurePicks, setFeaturePicks] = useState<Record<string, string[]>>({})
  const [featurePickerKey, setFeaturePickerKey] = useState<string | null>(null)

  const hitDie = parseHitDie(classRecord.hit_die)
  const conMod = abilityModifier(effectiveAbilities.con)
  const avgHpIncrease = Math.floor(hitDie / 2) + 1 + conMod

  const oldProf = proficiencyBonus(character.level)
  const newProf = proficiencyBonus(storedLevel)

  const newEntry = classRecord.levels?.[String(newLevel)]
  const newFeatures = newEntry?.features ?? []
  const isASILevel = newFeatures.some(f => f.toLowerCase().includes('ability score improvement'))

  // A newly added class starts at level 0 with no subclass. Legacy fields are
  // only relevant for a single-class record without a populated classes array.
  const existingClass = character.classes?.find(c => c.classSlug === classRecord.slug)
  const isLegacyClass = !character.classes?.length && character.class === classRecord.slug
  const currentClassLevel = existingClass?.level ?? (isLegacyClass ? character.level : 0)
  const currentSubclass = (isLegacyClass ? character.subclass : existingClass?.subclassSlug) || null
  const subclassEntries = useMemo(() => {
    if (currentSubclass) return []
    return Object.values(subclasses ?? {})
      .filter(sub => sub.classSlug === classRecord.slug && sub.choiceLevel <= newLevel)
      .map(sub => ({ slug: sub.subclassSlug, detail: subclassToDetailItem(sub) }))
  }, [classRecord.slug, currentSubclass, newLevel, subclasses])
  const selectedSubclass = subclassEntries.find(entry => entry.slug === chosenSubclass)
  const nextSubclass = currentSubclass ?? selectedSubclass?.slug ?? null
  const oldSubclassRecord = currentSubclass
    ? subclasses?.[`${classRecord.slug}:${currentSubclass}`]
    : undefined
  const newSubclassRecord = nextSubclass
    ? subclasses?.[`${classRecord.slug}:${nextSubclass}`]
    : undefined

  const featureGroups = useMemo(
    () => levelUpFeatureChoices(
      classFeatures, classRecord.slug, nextSubclass, currentClassLevel, newLevel,
      currentSubclass, character.classFeatureChoices,
    ),
    [classFeatures, classRecord.slug, nextSubclass, currentClassLevel, newLevel, currentSubclass, character.classFeatureChoices],
  )

  const newSpellInfo = getSpellcastingInfo(classRecord, newLevel, newSubclassRecord)
  const oldProfile = parseClassSlots(classRecord, currentClassLevel, oldSubclassRecord)
  const newProfile = parseClassSlots(classRecord, newLevel, newSubclassRecord)
  // For prepared casters the per-level prep-limit delta drives the spell prompt;
  // derive the casting-ability modifier from the (pre-level-up) effective scores.
  const castingShort = classRecord.spellcasting?.ability
    ? ABILITY_FULL_TO_SHORT[classRecord.spellcasting.ability.toLowerCase()]
    : undefined
  const castingMod = castingShort ? abilityModifier(effectiveAbilities[castingShort]) : 0
  const spellIncrease = getSpellsKnownIncrease(
    classRecord, currentClassLevel, newLevel, castingMod, oldSubclassRecord, newSubclassRecord,
  )

  const newMaxSpellLevel = useMemo(() => {
    if (newProfile.kind === 'slots' || newProfile.kind === 'slots+pact') {
      const levels = Object.keys(newProfile.slotsByLevel).map(Number)
      const pactLevel = newProfile.kind === 'slots+pact' ? newProfile.pactSlotLevel : 0
      return Math.max(1, pactLevel, ...levels)
    }
    if (newProfile.kind === 'pact') return newProfile.slotLevel
    return 1
  }, [newProfile])

  const featPrereqCtx = useMemo((): FeatPrereqContext => ({
    level: storedLevel,
    classSlugs: character.classes.length > 0
      ? character.classes.map(c => c.classSlug)
      : [character.class],
    raceSlug: character.race,
    abilities: effectiveAbilities,
    knownFeatSlugs: character.feats,
    hasSpellcasting: classRecord.spellcasting !== null,
    hasPactMagic: character.classes.some(c => c.classSlug === 'warlock') || character.class === 'warlock',
    armorProficiencies: classRecord.armor_proficiencies,
    weaponProficiencies: classRecord.weapon_proficiencies,
    backgroundSlug: character.background,
  }), [storedLevel, character, classRecord])

  useEffect(() => {
    if (!open) return
    setHpAdd(Math.max(1, avgHpIncrease))
    setNewSpells([])
    setNewCantrips([])
    setAsiChoices([])
    setAsiMode('asi')
    setChosenFeat(null)
    setFeatAsiChoice(null)
    setFeatSkillChoices([])
    setFeatExpertiseChoice(null)
    setSpellBrowseAll(false)
    setChosenSubclass(null)
    setSubclassPickerOpen(false)
    setFeaturePicks({})
    setFeaturePickerKey(null)
    loadSpellsData().then(setAllSpells).catch(() => {})
    loadFeatsData().then(setAllFeats).catch(() => {})
  }, [open])

  // Spell entry lists — use JSON key (not s.slug which has "spell:" prefix)
  const nextSpellSource = { classSlug: classRecord.slug, subclassSlug: nextSubclass }
  const alreadyKnown = useMemo(
    () => new Set(character.spells.map(spellGrantKey)),
    [character.spells],
  )

  function buildSpellEntries(level: number | null) {
    const baseClass = spellBrowseAll ? null : (newSpellInfo.spellListClass ?? classRecord.slug)
    return Object.entries(allSpells)
      .filter(([key, s]) => {
        if (alreadyKnown.has(spellGrantKey({ slug: key, source: nextSpellSource }))) return false
        if (level !== null && s.level !== level) return false
        if (level === null && s.level === 0) return false
        if (level === null && s.level > newMaxSpellLevel) return false
        if (baseClass && !s.classes.includes(baseClass)) return false
        return true
      })
      .map(([key, s]) => ({
        slug: key,
        detail: {
          name: s.name,
          subtitle: `${s.level === 0 ? 'Cantrip' : `Level ${s.level}`} · ${s.school}`,
          description: s.description,
          sections: [
            { label: 'Casting Time', value: s.casting_time },
            { label: 'Range', value: s.range },
            { label: 'Duration', value: s.duration },
            { label: 'Components', value: componentStr(s.components) },
            ...(s.at_higher_levels ? [{ label: 'At Higher Levels', value: s.at_higher_levels }] : []),
          ],
        },
        group: spellGroup(s.level),
      } as SelectionEntry))
  }

  const spellEntries = useMemo(() => buildSpellEntries(null), [allSpells, alreadyKnown, spellBrowseAll, newSpellInfo.spellListClass, classRecord.slug, newMaxSpellLevel, nextSubclass])
  const cantripEntries = useMemo(() => buildSpellEntries(0), [allSpells, alreadyKnown, spellBrowseAll, newSpellInfo.spellListClass, classRecord.slug, nextSubclass])

  function rollHp() {
    setHpAdd(Math.max(1, rollDie(hitDie as DieType) + conMod))
  }

  function toggleAsi(ab: AbilityName) {
    setAsiChoices(c => toggleAsiSelection(c, ab))
  }

  async function handleApply() {
    if (saving) return
    const changes: Partial<NewCharacter> = {
      level: storedLevel,
      maxHp: character.maxHp + hpAdd,
      currentHp: character.currentHp + hpAdd,
    }

    // Apply new spells
    const addedSpells = buildLevelUpSpells(
      classRecord, newLevel, newCantrips, newSpells, character.spells, newSubclassRecord,
      { classSlug: classRecord.slug, subclassSlug: nextSubclass },
    )
    if (addedSpells.length) {
      changes.spells = [...character.spells, ...addedSpells]
    }

    // Apply ASI or Feat
    if (isASILevel) {
      if (asiMode === 'feat' && chosenFeat) {
        const feat = allFeats[chosenFeat]
        const newFeatChoices = { ...character.featChoices }
        const hasAnyChoice = featAsiChoice || featSkillChoices.length > 0 || featExpertiseChoice
        const hasStatEffect = feat && (feat.effects ?? []).length > 0
        if (hasAnyChoice) {
          newFeatChoices[chosenFeat] = {
            ...(featAsiChoice ? { asiAbility: featAsiChoice } : {}),
            ...(featSkillChoices.length > 0 ? { skillChoices: featSkillChoices } : {}),
            ...(featExpertiseChoice ? { expertiseSkill: featExpertiseChoice } : {}),
          }
        } else if (hasStatEffect) {
          newFeatChoices[chosenFeat] = {}
        }
        // Feat stat effects (ASI/speed/initiative/saves) are derived at render
        // time from feats + featChoices — nothing else to write here
        changes.feats = [...character.feats, chosenFeat]
        changes.featChoices = newFeatChoices
      } else if (asiMode === 'asi' && asiChoices.length > 0) {
        const newAbilities = { ...character.abilities }
        for (const ab of asiChoices) {
          newAbilities[ab] = Math.min(20, (newAbilities[ab] ?? 10) + 1)
        }
        changes.abilities = newAbilities
      }
    }

    // Apply newly chosen feature options (maneuvers, invocations, …)
    if (featureGroups.length) {
      const merged = { ...character.classFeatureChoices }
      let changed = false
      for (const { group } of featureGroups) {
        const picks = featurePicks[group.key] ?? []
        if (picks.length) {
          merged[group.key] = [...(merged[group.key] ?? []), ...picks]
          changed = true
        }
      }
      if (changed) changes.classFeatureChoices = merged
    }

    setSaving(true)
    try {
      setSaveFailed(!await onApply(changes, nextSubclass))
    } finally {
      setSaving(false)
    }
  }

  const chosenFeatData = chosenFeat ? allFeats[chosenFeat] : null
  const chosenFeatNeedsAsiChoice = chosenFeatData ? featHasChoiceAsi(chosenFeatData) : false
  const chosenFeatAsiOptions = chosenFeatData ? featChoiceAsiOptions(chosenFeatData) : []
  const chosenFeatSkillCount = chosenFeatData
    ? ((chosenFeatData.effects ?? []).find(e => e.type === 'skill_proficiency') as { count?: number } | undefined)?.count ?? 0
    : 0
  const chosenFeatNeedsExpertise = chosenFeatData
    ? (chosenFeatData.effects ?? []).some(e => e.type === 'expertise')
    : false

  const ALL_SKILLS = Object.keys(SKILL_ABILITY_MAP) as SkillName[]

  function skillDisplayName(skill: SkillName): string {
    return skill.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase())
  }

  const spellsStillNeeded = spellIncrease.spells - newSpells.length
  const cantripsStillNeeded = spellIncrease.cantrips - newCantrips.length
  const asiStillNeeded = isASILevel && (
    asiMode === 'asi'
      ? asiChoices.length < 2
      : chosenFeat === null
          || (chosenFeatNeedsAsiChoice && featAsiChoice === null)
          || (chosenFeatSkillCount > 0 && featSkillChoices.length < chosenFeatSkillCount)
          || (chosenFeatNeedsExpertise && featExpertiseChoice === null)
  )
  const featuresStillNeeded = featureGroups.some(
    ({ group, delta }) => (featurePicks[group.key]?.length ?? 0) < delta,
  )

  // Soft-lock: leveling up no longer requires every choice to be made. List what's
  // still unchosen so the player can finish it or proceed anyway (homebrew).
  const pendingChoices: string[] = []
  if (subclassEntries.length && !selectedSubclass) pendingChoices.push('a subclass')
  if (cantripsStillNeeded > 0) pendingChoices.push(`${cantripsStillNeeded} more cantrip${cantripsStillNeeded > 1 ? 's' : ''}`)
  if (spellsStillNeeded > 0) pendingChoices.push(`${spellsStillNeeded} more spell${spellsStillNeeded > 1 ? 's' : ''}`)
  if (asiStillNeeded) pendingChoices.push(asiMode === 'feat' ? 'a feat choice' : 'an ability score improvement')
  if (featuresStillNeeded) pendingChoices.push('a class-feature selection')
  const canApply = pendingChoices.length === 0

  return (
    <>
      <Dialog open={open} onOpenChange={o => !o && onClose()}>
        <DialogContent className="max-w-sm overflow-y-auto max-h-[90dvh]">
          <DialogHeader>
            <DialogTitle style={{ color: 'var(--color-accent-gold)' }}>
              Level {newLevel}!
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-5 text-sm">

            {subclassEntries.length > 0 && (
              <Section title={`${classRecord.name} Subclass`} accent>
                <Button variant="outline" size="sm" onClick={() => setSubclassPickerOpen(true)}>
                  {selectedSubclass ? `Change ${selectedSubclass.detail.name}` : 'Choose Subclass'}
                </Button>
              </Section>
            )}

            {/* New features */}
            {newFeatures.length > 0 && (
              <Section title="New Features" accent>
                <ul className="space-y-0.5">
                  {newFeatures.map(f => (
                    <li key={f} className="text-sm">{f}</li>
                  ))}
                </ul>
              </Section>
            )}

            {/* Proficiency bonus */}
            {newProf > oldProf && (
              <Section title="Proficiency Bonus">
                <p className="text-sm">
                  <span className="text-muted-foreground">+{oldProf}</span>
                  <span className="mx-2">→</span>
                  <span className="font-bold" style={{ color: 'var(--color-accent-gold)' }}>+{newProf}</span>
                </p>
              </Section>
            )}

            {/* HP increase */}
            <Section title="Hit Points">
              <div className="space-y-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <Button variant="outline" size="sm" onClick={rollHp} className="text-xs h-7">
                    Roll d{hitDie}
                  </Button>
                  <span className="text-xs text-muted-foreground">or enter manually</span>
                  <StepperField
                    value={hpAdd}
                    onSave={v => setHpAdd(Math.max(1, v))}
                    min={1}
                    max={50}
                    size="sm"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {hpAdd > 0
                    ? <>Adding <span className="font-semibold text-foreground">+{hpAdd} HP</span>
                        {conMod !== 0 && <> · CON mod included ({conMod >= 0 ? `+${conMod}` : conMod})</>}
                      </>
                    : 'Roll or enter HP to add'}
                  {' '}· avg {Math.max(1, avgHpIncrease)}
                </p>
              </div>
            </Section>

            {/* Spell slots change */}
            {newProfile.kind !== 'none' && oldProfile.kind !== newProfile.kind && (
              <Section title="Spell Slots">
                <p className="text-xs text-muted-foreground">Updated slot table applied on level up.</p>
              </Section>
            )}
            {newProfile.kind === 'slots' && oldProfile.kind === 'slots' && (
              <Section title="Spell Slots">
                {(Object.entries(newProfile.slotsByLevel) as [string, number][])
                  .filter(([lvl, n]) => n !== (oldProfile.slotsByLevel[parseInt(lvl) as SpellLevel] ?? 0))
                  .map(([lvl, n]) => {
                    const old = oldProfile.slotsByLevel[parseInt(lvl) as SpellLevel] ?? 0
                    return (
                      <p key={lvl} className="text-xs">
                        {spellGroup(parseInt(lvl))} slots:
                        <span className="text-muted-foreground mx-1">{old}</span>→
                        <span className="font-bold ml-1" style={{ color: 'var(--color-accent-gold)' }}>{n}</span>
                      </p>
                    )
                  })}
              </Section>
            )}

            {/* Cantrips to learn */}
            {spellIncrease.cantrips > 0 && (
              <Section title={`Cantrips — choose ${spellIncrease.cantrips}`} accent>
                <div className="space-y-2">
                  <div className="flex gap-2 flex-wrap">
                    {newCantrips.map(slug => (
                      <span
                        key={slug}
                        className="text-xs px-2 py-0.5 rounded-full cursor-pointer"
                        style={{ background: 'var(--color-accent-gold)', color: '#000' }}
                        onClick={() => setNewCantrips(c => c.filter(s => s !== slug))}
                      >
                        {allSpells[slug]?.name ?? slug} ✕
                      </span>
                    ))}
                  </div>
                  {cantripsStillNeeded > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCantripPickerOpen(true)}
                      className="text-xs h-7"
                    >
                      Choose cantrip{cantripsStillNeeded > 1 ? `s (${cantripsStillNeeded} left)` : ''}
                    </Button>
                  )}
                </div>
              </Section>
            )}

            {/* Spellbook additions are learned; list-prepared casters prepare picks. */}
            {spellIncrease.spells > 0 && (
              <Section
                title={`${newSpellInfo.casterKind === 'prepared' && !isSpellbookCaster(classRecord.slug) ? 'Spells to Prepare' : 'Spells to Learn'} — choose ${spellIncrease.spells}`}
                accent
              >
                <div className="space-y-2">
                  <div className="flex gap-2 flex-wrap">
                    {newSpells.map(slug => (
                      <span
                        key={slug}
                        className="text-xs px-2 py-0.5 rounded-full cursor-pointer"
                        style={{ background: 'var(--color-accent-gold)', color: '#000' }}
                        onClick={() => setNewSpells(s => s.filter(x => x !== slug))}
                      >
                        {allSpells[slug]?.name ?? slug} ✕
                      </span>
                    ))}
                  </div>
                  {spellsStillNeeded > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSpellPickerOpen(true)}
                      className="text-xs h-7"
                    >
                      Choose spell{spellsStillNeeded > 1 ? `s (${spellsStillNeeded} left)` : ''}
                    </Button>
                  )}
                  <button
                    onClick={() => setSpellBrowseAll(b => !b)}
                    className="text-[11px] text-muted-foreground hover:text-foreground underline"
                  >
                    {spellBrowseAll ? 'Show class spells only' : 'Browse all classes'}
                  </button>
                </div>
              </Section>
            )}

            {/* Prepared caster note — only when no new prep slot opened this level */}
            {newSpellInfo.casterKind === 'prepared' && !isSpellbookCaster(classRecord.slug) && spellIncrease.spells === 0 && (
              <Section title="Spell Preparation">
                <p className="text-xs text-muted-foreground">
                  You can prepare spells from the {classRecord.slug} spell list — use the Spells section on your sheet.
                </p>
              </Section>
            )}

            {/* ASI or Feat */}
            {isASILevel && (
              <Section title="Ability Score Improvement" accent>
                {/* Mode toggle */}
                <div className="flex gap-1 mb-3">
                  {(['asi', 'feat'] as const).map(mode => (
                    <button
                      key={mode}
                      onClick={() => setAsiMode(mode)}
                      className="px-3 py-1 text-xs rounded-md capitalize transition-colors"
                      style={{
                        background: asiMode === mode ? 'var(--color-accent-gold)' : undefined,
                        color: asiMode === mode ? '#000' : undefined,
                        border: '1px solid var(--color-border-raw)',
                      }}
                    >
                      {mode === 'asi' ? 'Ability Score' : 'Take a Feat'}
                    </button>
                  ))}
                </div>

                {asiMode === 'asi' && (
                  <>
                    <p className="text-xs text-muted-foreground mb-2">
                      Choose up to 2 abilities to increase by +1 each (or the same ability twice for +2).
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {ABILITY_ORDER.map(ab => {
                        const count = asiChoices.filter(x => x === ab).length
                        const maxed = effectiveAbilities[ab] + count >= 20
                        const atCap = asiChoices.length >= 2
                        return (
                          <button
                            key={ab}
                            onClick={() => !maxed && toggleAsi(ab)}
                            disabled={maxed || (atCap && count === 0)}
                            className={cn(
                              'text-xs px-2 py-1.5 rounded border transition-colors text-left',
                              count > 0 && 'font-bold',
                            )}
                            style={{
                              background: count > 0 ? 'var(--color-accent-gold)' : undefined,
                              color: count > 0 ? '#000' : undefined,
                              borderColor: 'var(--color-border-raw)',
                              opacity: maxed || (atCap && count === 0) ? 0.4 : 1,
                            }}
                          >
                            {ABILITY_SHORT[ab]}
                            {count > 0 && ` +${count}`}
                          </button>
                        )
                      })}
                    </div>
                    {asiChoices.length > 0 && (
                      <p className="text-xs mt-1" style={{ color: 'var(--color-accent-gold)' }}>
                        {asiChoices.length}/2 chosen
                      </p>
                    )}
                  </>
                )}

                {asiMode === 'feat' && (
                  <div className="space-y-2">
                    {chosenFeat ? (
                      <>
                        <div className="flex items-center gap-2">
                          <button
                            className="text-xs px-2 py-0.5 rounded-full font-medium hover:opacity-80 transition-opacity"
                            style={{ background: 'var(--color-accent-gold)', color: '#000' }}
                            onClick={() => setFeatDetailOpen(true)}
                          >
                            {allFeats[chosenFeat]?.name ?? chosenFeat}
                          </button>
                          <span className="flex-1" />
                          <button
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                            onClick={() => { setFeatPickerOpen(true); setFeatAsiChoice(null); setFeatSkillChoices([]); setFeatExpertiseChoice(null) }}
                          >
                            Change
                          </button>
                          <button
                            className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                            onClick={() => { setChosenFeat(null); setFeatAsiChoice(null); setFeatSkillChoices([]); setFeatExpertiseChoice(null) }}
                          >
                            ✕
                          </button>
                        </div>
                        {chosenFeatNeedsAsiChoice && (
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">Choose ability to increase by 1:</p>
                            <div className="grid grid-cols-3 gap-1">
                              {chosenFeatAsiOptions.map(opt => {
                                const ab = ABILITY_FULL_TO_SHORT[opt.toLowerCase()]
                                if (!ab) return null
                                const current = effectiveAbilities[ab] ?? 10
                                const selected = featAsiChoice === ab
                                return (
                                  <button
                                    key={opt}
                                    disabled={current >= 20}
                                    onClick={() => setFeatAsiChoice(ab)}
                                    className="text-xs px-2 py-1.5 rounded border transition-colors"
                                    style={{
                                      background: selected ? 'var(--color-accent-gold)' : undefined,
                                      color: selected ? '#000' : undefined,
                                      borderColor: 'var(--color-border-raw)',
                                      opacity: current >= 20 ? 0.4 : 1,
                                    }}
                                  >
                                    {ABILITY_SHORT[ab]}{selected && ' +1'}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )}
                        {chosenFeatSkillCount > 0 && (
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">
                              Choose {chosenFeatSkillCount === 1 ? 'a skill' : `${chosenFeatSkillCount} skills`} to gain proficiency in
                              {featSkillChoices.length > 0 && ` (${featSkillChoices.length}/${chosenFeatSkillCount})`}:
                            </p>
                            <div className="grid grid-cols-2 gap-1">
                              {ALL_SKILLS.filter(sk => !character.skillProficiencies[sk]).map(sk => {
                                const selected = featSkillChoices.includes(sk)
                                const disabled = !selected && featSkillChoices.length >= chosenFeatSkillCount
                                return (
                                  <button
                                    key={sk}
                                    disabled={disabled}
                                    onClick={() => setFeatSkillChoices(prev =>
                                      prev.includes(sk) ? prev.filter(s => s !== sk)
                                        : prev.length < chosenFeatSkillCount ? [...prev, sk] : prev,
                                    )}
                                    className="text-xs px-2 py-1 rounded border text-left transition-colors"
                                    style={{
                                      background: selected ? 'var(--color-accent-gold)' : undefined,
                                      color: selected ? '#000' : undefined,
                                      borderColor: 'var(--color-border-raw)',
                                      opacity: disabled ? 0.4 : 1,
                                    }}
                                  >
                                    {skillDisplayName(sk)}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )}
                        {chosenFeatNeedsExpertise && (
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">Choose a skill for expertise (must be proficient):</p>
                            <div className="grid grid-cols-2 gap-1">
                              {[
                                ...Object.keys(character.skillProficiencies) as SkillName[],
                                ...featSkillChoices.filter(sk => !character.skillProficiencies[sk]),
                              ].map(sk => {
                                const selected = featExpertiseChoice === sk
                                return (
                                  <button
                                    key={sk}
                                    onClick={() => setFeatExpertiseChoice(sk)}
                                    className="text-xs px-2 py-1 rounded border text-left transition-colors"
                                    style={{
                                      background: selected ? 'var(--color-accent-gold)' : undefined,
                                      color: selected ? '#000' : undefined,
                                      borderColor: 'var(--color-border-raw)',
                                    }}
                                  >
                                    {skillDisplayName(sk)}
                                  </button>
                                )
                              })}
                              {Object.keys(character.skillProficiencies).length === 0 && featSkillChoices.length === 0 && (
                                <p className="col-span-2 text-xs text-muted-foreground italic">No proficient skills yet.</p>
                              )}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <button
                        onClick={() => setFeatPickerOpen(true)}
                        className="text-sm hover:opacity-75 transition-opacity"
                        style={{ color: 'var(--color-accent-gold)' }}
                      >
                        + Choose feat
                      </button>
                    )}
                  </div>
                )}
              </Section>
            )}

            {/* New class-feature choices (maneuvers, invocations, metamagic, …) */}
            {featureGroups.map(({ group, delta }) => {
              const picks = featurePicks[group.key] ?? []
              const optBySlug = new Map(group.options.map(o => [o.slug, o]))
              const need = delta - picks.length
              const atCap = picks.length >= delta
              const overCap = picks.length > delta
              return (
                <Section key={group.key} title={`${group.label} — choose ${delta}`} accent>
                  <div className="space-y-2">
                    {overCap && (
                      <p className="text-[11px]" style={{ color: 'var(--color-accent-red)' }}>
                        ⚠ Over the {delta} this level allows (homebrew).
                      </p>
                    )}
                    <div className="flex gap-2 flex-wrap">
                      {picks.map(slug => (
                        <span
                          key={slug}
                          className="text-xs px-2 py-0.5 rounded-full cursor-pointer"
                          style={{ background: 'var(--color-accent-gold)', color: '#000' }}
                          onClick={() => setFeaturePicks(p => ({ ...p, [group.key]: (p[group.key] ?? []).filter(s => s !== slug) }))}
                        >
                          {optBySlug.get(slug)?.name ?? slug} ✕
                        </span>
                      ))}
                    </div>
                    {/* Soft cap (homebrew): adding past the level's delta is allowed, just flagged. */}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setFeaturePickerKey(group.key)}
                      className="text-xs h-7"
                      style={atCap ? { color: 'var(--color-accent-red)', borderColor: 'var(--color-accent-red)' } : undefined}
                    >
                      {atCap
                        ? `Add ${group.label.toLowerCase()} (over limit)`
                        : `Choose ${group.label.toLowerCase()}${need > 1 ? ` (${need} left)` : ''}`}
                    </Button>
                  </div>
                </Section>
              )
            })}

          </div>

          {!canApply && pendingChoices.length > 0 && (
            <p className="text-xs font-semibold" style={{ color: 'var(--color-accent-red)' }}>
              ⚠ Still unchosen: {pendingChoices.join(' · ')}. Finish above, or level up anyway (homebrew).
            </p>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            {saveFailed && <p role="alert" className="text-sm text-destructive">Level-up could not be saved. Your selections are still here.</p>}
            <Button disabled={saving} onClick={handleApply}>
              {canApply ? 'Level Up!' : 'Level Up anyway'}
            </Button>
          </DialogFooter>

          {/* Keep all portaled pickers inside this dialog’s React tree so a touch
              that closes a picker cannot also dismiss the level-up dialog. */}
          {(() => {
            const info = featurePickerKey ? featureGroups.find(g => g.group.key === featurePickerKey) : null
            if (!info) return null
            const taken = new Set([
              ...(character.classFeatureChoices[info.group.key] ?? []),
              ...(featurePicks[info.group.key] ?? []),
            ])
            const selectedOptionSlugs = allSelectedOptionSlugs(character.classFeatureChoices)
            for (const { group } of featureGroups) {
              for (const slug of featurePicks[group.key] ?? []) selectedOptionSlugs.add(slug)
            }
            const prereqCtx = {
              classLevel: newLevel,
              selectedOptionSlugs,
              knownSpellSlugs: new Set([
                ...character.spells.map(s => s.slug.replace(/^spell:/, '')),
                ...newCantrips,
              ]),
            }
            const entries = info.group.options
              .filter(o => !taken.has(o.slug))
              .map(o => ({
                slug: o.slug,
                detail: featureOptionToDetail(o),
                warning: meetsFeatureOptionPrereqs(o, prereqCtx) ? undefined : 'Req not met',
              }))
            return (
              <SelectionList
                entries={entries}
                value=""
                title={`Choose ${info.group.label}`}
                open={featurePickerKey !== null}
                multiSelect={info.delta - (featurePicks[info.group.key]?.length ?? 0) > 1}
                onClose={() => setFeaturePickerKey(null)}
                onSelect={slug => {
                  const cur = featurePicks[info.group.key] ?? []
                  // Soft cap: adding past the level's delta is allowed (homebrew); the
                  // group render flags it. Close once at/over the delta so each extra
                  // pick is a deliberate reopen.
                  if (!cur.includes(slug)) {
                    setFeaturePicks(p => ({ ...p, [info.group.key]: [...(p[info.group.key] ?? []), slug] }))
                  }
                  if (cur.length + 1 >= info.delta) setFeaturePickerKey(null)
                }}
              />
            )
          })()}

          <SelectionList
            entries={subclassEntries}
            value={selectedSubclass?.slug ?? ''}
            title={`Choose ${classRecord.name} Subclass`}
            open={subclassPickerOpen}
            onClose={() => setSubclassPickerOpen(false)}
            onSelect={slug => {
              setChosenSubclass(slug)
              setSubclassPickerOpen(false)
            }}
          />

          {/* Spell picker */}
          <SelectionList
            entries={spellEntries.filter(entry => !newSpells.includes(entry.slug))}
            value=""
            title={`Choose Spell${spellsStillNeeded > 1 ? 's' : ''}`}
            open={spellPickerOpen}
            onClose={() => setSpellPickerOpen(false)}
            onSelect={slug => {
              if (newSpells.length < spellIncrease.spells) {
                setNewSpells(s => s.includes(slug) || s.length >= spellIncrease.spells ? s : [...s, slug])
              }
              if (newSpells.length + 1 >= spellIncrease.spells) setSpellPickerOpen(false)
            }}
            groupOrder={LEVEL_GROUP_ORDER}
          />

          {/* Cantrip picker */}
          <SelectionList
            entries={cantripEntries.filter(entry => !newCantrips.includes(entry.slug))}
            value=""
            title="Choose Cantrip"
            open={cantripPickerOpen}
            onClose={() => setCantripPickerOpen(false)}
            onSelect={slug => {
              if (newCantrips.length < spellIncrease.cantrips) {
                setNewCantrips(c => c.includes(slug) || c.length >= spellIncrease.cantrips ? c : [...c, slug])
              }
              if (newCantrips.length + 1 >= spellIncrease.cantrips) setCantripPickerOpen(false)
            }}
            groupOrder={['Cantrip']}
          />

          {/* Feat picker */}
          <SelectionList
            entries={Object.entries(allFeats)
              .filter(([key]) => !character.feats.includes(key))
              .map(([key, feat]) => ({
                slug: key,
                warning: feat.prerequisites.length && !meetsFeatPrerequisites(feat, featPrereqCtx)
                  ? 'Req not met'
                  : undefined,
                detail: {
                  name: feat.name,
                  subtitle: feat.prerequisites.length ? `Prerequisite: ${feat.prerequisites.join(', ')}` : undefined,
                  description: feat.description,
                  sections: [],
                },
              }))}
            value={chosenFeat ?? ''}
            title="Choose Feat"
            open={featPickerOpen}
            onClose={() => setFeatPickerOpen(false)}
            onSelect={key => {
              setChosenFeat(key)
              setFeatAsiChoice(null)
              setFeatSkillChoices([])
              setFeatExpertiseChoice(null)
              setFeatPickerOpen(false)
            }}
          />

          {/* Feat detail popup */}
          {chosenFeat && chosenFeatData && (
            <DetailPopup
              item={{
                name: chosenFeatData.name,
                subtitle: chosenFeatData.prerequisites.length
                  ? `Prerequisite: ${chosenFeatData.prerequisites.join(', ')}`
                  : undefined,
                description: chosenFeatData.description,
                sections: [],
              }}
              mode="view"
              open={featDetailOpen}
              onClose={() => setFeatDetailOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
