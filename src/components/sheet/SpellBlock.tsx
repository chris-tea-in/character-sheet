import { useEffect, useMemo, useState } from 'react'
import { Plus, X, BookOpen, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelectionList } from '@/components/SelectionList'
import { InfoPopup } from '@/components/InfoPopup'
import { StepperField } from './StepperField'
import {
  getSpellcastingInfo,
  isSpellbookCaster,
  spellSourceKey,
  getSpellSourceChoices,
  getSpellPickerLimits,
  resolveCastingAbility,
} from '@/lib/spellcasting'
import type { SpellcastingProfile, CasterKind, SpellSourceChoice } from '@/lib/spellcasting'
import { useRollDispatch } from '@/lib/useRollDispatch'
import { abilityModifier } from '@/lib/dice'
import { loadSpellsData } from '@/lib/data'
import { ORDINALS, LEVEL_GROUP_ORDER, spellGroup, componentStr } from '@/lib/spells'
import { normalizeCastingTime, ACTION_ECONOMY_ORDER } from '@/lib/actionEconomy'
import { cn } from '@/lib/utils'
import { RollButton } from '@/components/sheet/RollButton'
import { parseSpellDamage } from '@/lib/spellDamage'
import type { ParsedSpellDamage } from '@/lib/spellDamage'
import { parseSpellHeal } from '@/lib/spellHeal'
import type { ParsedSpellHeal } from '@/lib/spellHeal'
import { mergeCustomSpells } from '@/lib/customContent'
import { CustomSpellDialog } from './CustomSpellDialog'
import { StatBreakdown } from './StatBreakdown'
import { hasSpellGrantCollision, spellGrantKey, spellInstanceKey, spellsForSource } from '@/lib/spellInstances'
import { generateId } from '@/lib/uuid'
import { ClassAbilitiesSection } from './ClassAbilitiesSection'
import { SelectedFeaturesSection } from './SelectedFeaturesSection'
import { SpellSlotTracker } from '@/components/shared/SpellSlotTracker'
import type { CustomSpellDamage } from './CustomSpellDialog'
import type { FeatureDescriptions } from '@/lib/data'
import type { ClassAbility, ClassData, ClassFeatureData, SpellData, SubclassData } from '@/types/data'
import type { Character, CharacterSpell, ClassEntry, NewCharacter, SpellSource } from '@/types/character'
import type { SelectionEntry, TabConfig } from '@/components/SelectionList'
import type { DerivedStats, SpellCastingStats } from '@/lib/characterStats'

interface Props {
  character: Character
  classRecord: ClassData
  classLevel: number
  /** Subclass-owned casting rules, when the primary class is a casting subclass. */
  subclass?: SubclassData
  derived: DerivedStats
  // Resource-backed class abilities (Lay on Hands, Rage, Ki …) shown as a section
  // of this block; gated/sized per OWNING class inside ClassAbilitiesSection —
  // never by the primary-class `classLevel` prop above (INV-2).
  classAbilities: ClassAbility[]
  classFeatures: ClassFeatureData | null
  featureDescriptions: FeatureDescriptions
  /** All class entries/catalogs, so multiclass spell lists can be switched by source. */
  classEntries?: ClassEntry[]
  classData?: Record<string, ClassData>
  subclassData?: Record<string, SubclassData>
  overrideSlotProfile?: SpellcastingProfile
  overrideCasterKind?: CasterKind
  onSave: (changes: Partial<NewCharacter>) => void
}

// The raw SpellData.slug field carries a "spell:" prefix; the JSON is keyed without it.
const normalizeSlug = (slug: string) => slug.replace(/^spell:/, '')

function sourceStateForSpell(
  cs: CharacterSpell,
  spell: SpellData | undefined,
  derived: DerivedStats,
): {
  choices: SpellCastingStats[]
  selected?: SpellCastingStats
  stats?: SpellCastingStats
  needsSource: boolean
} {
  const all = Object.values(derived.spellcastingBySource)
  const matching = spell?.classes?.length
    ? all.filter(stats => spell.classes.includes(stats.spellListClass ?? stats.source.classSlug))
    : []
  const choices = matching.length > 0 ? matching : all
  const selectedStats = cs.source
    ? choices.find(stats => stats.source.classSlug === cs.source!.classSlug
      && (cs.source!.subclassSlug === undefined
        || (stats.source.subclassSlug ?? null) === (cs.source!.subclassSlug ?? null)))
    : undefined
  return {
    choices,
    selected: selectedStats,
    stats: selectedStats ?? (choices.length === 1 ? choices[0] : undefined),
    needsSource: choices.length > 1 && !selectedStats,
  }
}

function SpellRow({
  spell,
  charSpell,
  showPreparedToggle,
  homebrew,
  catalogDamage,
  catalogHeal,
  onTogglePrepared,
  onRemove,
  onHit,
  onDamage,
  onHeal,
  onSetDamage,
  attackRollMode,
  sourceChoices,
  selectedSourceKey,
  onSourceChange,
  needsSource,
}: {
  spell: SpellData | undefined
  charSpell: CharacterSpell
  showPreparedToggle: boolean
  homebrew?: boolean   // spell level is above your slot levels — allowed, flagged
  catalogDamage: ParsedSpellDamage | null
  catalogHeal: ParsedSpellHeal | null
  onTogglePrepared: () => void
  onRemove: () => void
  onHit: () => void
  onDamage: () => void
  onHeal: () => void
  onSetDamage: (patch: Partial<CharacterSpell>) => void
  attackRollMode?: 'adv' | 'dis'
  sourceChoices: SpellCastingStats[]
  selectedSourceKey?: string
  onSourceChange: (source: SpellSource | undefined) => void
  needsSource: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const level = spell?.level ?? 0
  const levelLabel = level === 0 ? 'Cantrip' : `Lv ${level}`
  const economy = normalizeCastingTime(spell?.casting_time)
  const dmgInputClass = 'w-16 bg-[var(--color-surface-2)] border border-border rounded px-1.5 py-0.5 text-xs text-foreground'
  // Classify what this spell does, to show the right roll button (#3b):
  //  • damage  → Dmg   • heals (no damage) → Heal   • neither → Utility (no roll)
  // A per-character damage override always counts as damage.
  const hasDamage = !!(charSpell.damageDice || catalogDamage?.dice)
  const hasHeal = !hasDamage && !!catalogHeal
  const usingCatalog = !charSpell.damageDice && !!catalogDamage?.dice

  return (
    <div className="border-b border-border last:border-0">
      <div className="flex flex-wrap items-center gap-2 py-2">
        <span
          className="text-[10px] font-bold px-1.5 py-0.5 rounded flex-none"
          style={{ background: 'var(--color-surface-2)', color: 'var(--color-accent-gold)' }}
        >
          {levelLabel}
        </span>

        {(economy === 'bonus_action' || economy === 'reaction') && (
          <span
            className="text-[10px] font-bold px-1.5 py-0.5 rounded flex-none"
            title={economy === 'bonus_action' ? 'Bonus action' : 'Reaction'}
            style={{ background: 'var(--color-surface-2)', color: 'var(--color-accent-gold)' }}
          >
            {economy === 'bonus_action' ? 'BA' : 'R'}
          </span>
        )}

        <button
          onClick={() => setExpanded(e => !e)}
          className="min-w-24 flex-1 text-left text-sm font-medium hover:opacity-75"
        >
          <span className="block truncate">{spell?.name ?? normalizeSlug(charSpell.slug)}</span>
          {spell?.school && (
            <span className="block text-xs font-normal capitalize text-muted-foreground">
              {spell.school}
            </span>
          )}
        </button>

        {homebrew && (
          <span
            className="text-[9px] uppercase tracking-wide flex-none"
            style={{ color: 'var(--color-accent-red)' }}
            title="Above your spell-slot levels — kept as homebrew"
          >
            homebrew
          </span>
        )}

        {spell && level > 0 && showPreparedToggle && (
          <div className="flex flex-col items-center gap-0.5 flex-none">
            <button
              onClick={onTogglePrepared}
              className="w-5 h-5 rounded border-2 transition-colors"
              style={{
                borderColor: 'var(--color-accent-gold)',
                background: charSpell.prepared ? 'var(--color-accent-gold)' : 'transparent',
              }}
              title={charSpell.prepared ? 'Prepared' : 'Not prepared'}
            />
            <span className="text-[9px] text-muted-foreground leading-none">Prepared</span>
          </div>
        )}

        <div className="flex items-center gap-1 flex-none">
          <RollButton
            label="Hit"
            rollMode={attackRollMode}
            onClick={onHit}
            disabled={needsSource}
            title={needsSource ? 'Choose the class that granted this spell first' : undefined}
          />
          {hasDamage ? (
            <RollButton label="Dmg" tone="gold" onClick={onDamage} />
          ) : hasHeal ? (
            <RollButton label="Heal" tone="gold" title="Roll how much you heal" onClick={onHeal} />
          ) : (
            <span
              className="text-[10px] text-muted-foreground italic px-1"
              title="No attack, damage, or healing — open for details / set damage manually"
            >
              Utility
            </span>
          )}
        </div>

        {sourceChoices.length > 1 && (
          <select
            value={selectedSourceKey ?? ''}
            onChange={e => {
              const selected = sourceChoices.find(choice => choice.key === e.target.value)
              onSourceChange(selected?.source)
            }}
            className="max-w-32 text-[10px] bg-[var(--color-surface-2)] border border-border rounded px-1 py-0.5 flex-none"
            title="Choose the class that granted this spell"
          >
            <option value="">Choose source</option>
            {sourceChoices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
          </select>
        )}

        {spell && (
          <button
            onClick={() => setExpanded(e => !e)}
            className="text-muted-foreground hover:text-foreground flex-none"
          >
            <BookOpen className="h-3.5 w-3.5" />
          </button>
        )}

        {/* X always visible for spells with no catalog data (can't expand to remove them otherwise) */}
        {!spell && (
          <button onClick={onRemove} className="text-muted-foreground hover:text-destructive flex-none">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {expanded && spell && (
        <div className="pb-3 px-1 space-y-1.5 text-xs text-muted-foreground">
          <div className="flex gap-4 flex-wrap">
            <span><span className="font-semibold text-foreground">Casting:</span> {spell.casting_time}</span>
            <span><span className="font-semibold text-foreground">Range:</span> {spell.range}</span>
            <span><span className="font-semibold text-foreground">Duration:</span> {spell.duration}</span>
            {spell.concentration && <span className="text-amber-400">Concentration</span>}
            {spell.ritual && <span className="text-purple-400">Ritual</span>}
          </div>
          <span><span className="font-semibold text-foreground">Components:</span> {componentStr(spell.components)}</span>
          <p className="text-foreground/80 leading-relaxed whitespace-pre-wrap">{spell.description}</p>
          {spell.at_higher_levels && (
            <p className="italic whitespace-pre-wrap">{spell.at_higher_levels}</p>
          )}

          {/* Damage for the Dmg button. Auto-detected from the spell text (shown as
              the placeholder); type a value only to override it. */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="font-semibold text-foreground">Damage:</span>
            <input
              key={`dice-${charSpell.slug}`}
              defaultValue={charSpell.damageDice ?? ''}
              onBlur={e => onSetDamage({ damageDice: e.target.value.trim() || undefined })}
              placeholder={catalogDamage?.dice ?? '8d6'}
              className={dmgInputClass}
            />
            <input
              key={`type-${charSpell.slug}`}
              defaultValue={charSpell.damageType ?? ''}
              onBlur={e => onSetDamage({ damageType: e.target.value.trim() || undefined })}
              placeholder={catalogDamage?.type ?? 'fire'}
              className={dmgInputClass}
            />
            {level > 0 && (
              <span className="flex items-center gap-1.5">
                <span className="text-muted-foreground">+ per slot above {level}:</span>
                <input
                  key={`per-${charSpell.slug}`}
                  defaultValue={charSpell.damagePerLevel ?? ''}
                  onBlur={e => onSetDamage({ damagePerLevel: e.target.value.trim() || undefined })}
                  placeholder={catalogDamage?.perLevel ?? '1d6'}
                  className="w-14 bg-[var(--color-surface-2)] border border-border rounded px-1.5 py-0.5 text-xs text-foreground"
                />
              </span>
            )}
          </div>
          {usingCatalog && (
            <p className="text-[11px] italic">
              Auto-detected: {catalogDamage!.dice}{catalogDamage!.type ? ` ${catalogDamage!.type}` : ''}
              {catalogDamage!.perLevel ? ` (+${catalogDamage!.perLevel}/slot)` : ''}. Type above to override.
            </p>
          )}
          {level === 0 && hasDamage && (
            <p className="text-[11px] italic">Cantrip damage scales automatically at levels 5 / 11 / 17.</p>
          )}

          <div className="flex justify-end pt-1">
            <button
              onClick={onRemove}
              className="flex items-center gap-1 hover:text-destructive transition-colors"
            >
              <X className="h-3.5 w-3.5" />
              <span>Remove</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}


export function SpellBlock({ character, classRecord, classLevel, subclass, derived, classAbilities, classFeatures, featureDescriptions, classEntries, classData, subclassData, overrideSlotProfile, overrideCasterKind, onSave }: Props) {
  const [allSpells, setAllSpells] = useState<Record<string, SpellData>>({})
  const [spellListOpen, setSpellListOpen] = useState(false)
  const [customSpellOpen, setCustomSpellOpen] = useState(false)
  const [bonusEditorOpen, setBonusEditorOpen] = useState(false)
  const [openBreakdown, setOpenBreakdown] = useState<null | 'attack' | 'dc'>(null)
  const { dispatch, dispatchDamage } = useRollDispatch(derived)

  useEffect(() => {
    loadSpellsData().then(setAllSpells).catch(() => {})
  }, [])

  // The catalog with this character's homebrew spells folded in (keyed by their
  // custom:<uuid> slug), so they list, view, and classify damage/heal like built-ins.
  const spellMap = useMemo(
    () => mergeCustomSpells(allSpells, character.customSpells) ?? allSpells,
    [allSpells, character.customSpells],
  )

  // A multiclass sheet has one shared slot tracker, but each class keeps its
  // own spell list and learned/prepared allowance.  Build the source choices
  // from the same resolver used for spell provenance so a martial class can
  // expose Eldritch Knight/Arcane Trickster/Profane Soul without pretending
  // the primary class is the caster.
  const sourceEntries = classEntries?.length
    ? classEntries
    : [{ classSlug: classRecord.slug, subclassSlug: subclass?.subclassSlug ?? null, level: classLevel }]
  const sourceCatalog = classData ?? { [classRecord.slug]: classRecord }
  const sourceSubclasses = subclassData ?? (subclass ? { [subclass.key]: subclass } : {})
  const casterChoices = useMemo<SpellSourceChoice[]>(() => {
    const resolved = getSpellSourceChoices(sourceEntries, sourceCatalog, sourceSubclasses)
    if (resolved.length > 0 || classEntries?.length) return resolved
    // Preserve the single-class behavior for callers that do not pass the
    // catalog maps (notably isolated sheet block tests).
    const info = getSpellcastingInfo(classRecord, classLevel, subclass)
    return info.casterKind === 'none'
      ? []
      : [{
          key: spellSourceKey({ classSlug: classRecord.slug, subclassSlug: subclass?.subclassSlug ?? null }),
          source: { classSlug: classRecord.slug, subclassSlug: subclass?.subclassSlug ?? null },
          className: classRecord.name,
          ...(subclass?.name ? { subclassName: subclass.name } : {}),
          spellListClass: info.spellListClass,
          info,
        }]
  }, [sourceEntries, sourceCatalog, sourceSubclasses, classEntries, classRecord, classLevel, subclass])
  const primarySourceKey = spellSourceKey({ classSlug: classRecord.slug, subclassSlug: subclass?.subclassSlug ?? null })
  const preferredCaster = casterChoices.find(choice => choice.key === primarySourceKey) ?? casterChoices[0]
  const [selectedCasterKey, setSelectedCasterKey] = useState(preferredCaster?.key ?? '')
  useEffect(() => {
    if (selectedCasterKey && casterChoices.some(choice => choice.key === selectedCasterKey)) return
    setSelectedCasterKey(preferredCaster?.key ?? '')
  }, [selectedCasterKey, casterChoices, preferredCaster])

  const selectedCaster = casterChoices.find(choice => choice.key === selectedCasterKey) ?? preferredCaster
  const selectedSource = selectedCaster?.source
  const selectedClassRecord = selectedSource
    ? (sourceCatalog[selectedSource.classSlug] ?? classRecord)
    : classRecord
  const selectedSubclass = selectedSource?.subclassSlug
    ? sourceSubclasses[`${selectedSource.classSlug}:${selectedSource.subclassSlug}`]
    : (selectedSource?.classSlug === classRecord.slug ? subclass : undefined)
  const selectedEntry = selectedSource
    ? sourceEntries.find(entry => entry.classSlug === selectedSource.classSlug
      && (selectedSource.subclassSlug === undefined
        || (entry.subclassSlug ?? null) === (selectedSource.subclassSlug ?? null)))
    : undefined
  const selectedClassLevel = selectedEntry?.level
    ?? (selectedSource?.classSlug === classRecord.slug ? classLevel : 0)
  const selectedInfo = selectedCaster?.info
    ?? getSpellcastingInfo(selectedClassRecord, selectedClassLevel, selectedSubclass)
  const { profile: rawProfile, casterKind: rawCasterKind } = selectedInfo
  const profile = overrideSlotProfile ?? rawProfile
  // Non-casters still get a Spellcasting section for continuity (and to hold spells gained
  // from items, feats, multiclassing, or homebrew) — just without the slot/attack/DC box.
  const isCaster = !(profile.kind === 'none' && rawProfile.kind === 'none')

  // The slot profile is shared across a multiclass, but this control is owned
  // by the selected caster.  Never let the old aggregate prepared/known hint
  // overwrite that class's own kind (Wizard/Warlock is the key regression).
  const casterKind = selectedCaster ? rawCasterKind : (overrideCasterKind ?? rawCasterKind)
  const isPreparedCaster = casterKind === 'prepared'
  // Wizard prepares a subset of its spellbook (show the Prepared toggle). Other
  // prepared casters prepare their whole list, so every spell is prepared (no toggle).
  const spellListClass = selectedInfo.spellListClass ?? selectedClassRecord.slug
  const isSpellbook = isPreparedCaster && isSpellbookCaster(spellListClass)
  const selectedSpellStats = selectedCasterKey
    ? derived.spellcastingBySource[selectedCasterKey]
    : undefined
  const spellAttackMod = selectedSpellStats?.spellAttackBonus ?? derived.spellAttackBonus
  // A primary martial class may render this block because a secondary caster
  // supplied the character's spells. Do not falsely stamp new manual/homebrew
  // entries with the martial class; leave them source-null for the normal
  // explicit picker when multiple casters are available.
  const activeClassSource = selectedSource ?? derived.spellcastingBySource[primarySourceKey]?.source
  // Highest level you have slots for — spells above it are castable only as homebrew
  // (RAW: "of a level for which you have spell slots"). Flagged, never blocked.
  const maxSlotLevel =
    profile.kind === 'slots' || profile.kind === 'slots+pact'
      ? Math.max(0, ...Object.keys(profile.slotsByLevel).map(Number))
      : profile.kind === 'pact' ? profile.slotLevel : 0

  // Normalized set of slugs the character already knows (strips legacy "spell:" prefix)
  const hasGrantForSource = (slug: string, source: SpellSource | undefined) => character.spells.some(spell =>
    normalizeSlug(spell.slug) === normalizeSlug(slug)
      && spellGrantKey({ slug: spell.slug, source: spell.source })
        === spellGrantKey({ slug, source }))

  const toEntry = ([key, s]: [string, SpellData]): SelectionEntry => ({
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
    // Soft cap: spells above your slot levels still appear, flagged as homebrew.
    ...(s.level > maxSlotLevel ? { warning: 'homebrew' } : {}),
  })

  const classSpellEntries: SelectionEntry[] = useMemo(() =>
    Object.entries(spellMap)
      .filter(([key]) => !hasGrantForSource(key, activeClassSource))
      .filter(([, s]) => s.classes.includes(spellListClass))
      .map(toEntry),
  [spellMap, character.spells, spellListClass, maxSlotLevel, activeClassSource])

  const allSpellEntries: SelectionEntry[] = useMemo(() =>
    Object.entries(spellMap)
      .filter(([key]) => !hasGrantForSource(key, activeClassSource))
      .map(toEntry),
  [spellMap, character.spells, maxSlotLevel, activeClassSource])

  const spellTabs: TabConfig[] = useMemo(() => [
    {
      label: selectedCaster
        ? `${selectedCaster.className}${selectedCaster.subclassName ? ` (${selectedCaster.subclassName})` : ''}`
        : selectedClassRecord.name,
      entries: classSpellEntries,
      groupOrder: LEVEL_GROUP_ORDER,
    },
    { label: 'All Spells', entries: allSpellEntries, groupOrder: LEVEL_GROUP_ORDER },
  ], [classSpellEntries, allSpellEntries, selectedCaster, selectedClassRecord.name])

  function addSpell(key: string) {
    // Single-model prepared casters (cleric/druid/paladin/artificer) prepare their
    // whole list, so a newly added spell is prepared immediately. Wizard (spellbook)
    // and known casters add unprepared.
    onSave({ spells: [...character.spells, {
      id: generateId(),
      slug: key,
      prepared: isPreparedCaster && !isSpellbook,
      ...(activeClassSource ? { source: activeClassSource } : {}),
    }] })
    setSpellListOpen(false)
  }

  // Homebrew spell: store the catalog-shaped def (so it resolves by slug via the
  // merged spell map) AND add the known-spell instance, with optional damage on
  // the instance (#6a). One write.
  function createCustomSpell(spell: SpellData, damage: CustomSpellDamage | null) {
    const instance: CharacterSpell = {
      id: generateId(),
      slug: spell.slug,
      prepared: isPreparedCaster && !isSpellbook,
      ...(activeClassSource ? { source: activeClassSource } : {}),
    }
    if (damage) { instance.damageDice = damage.dice; if (damage.type) instance.damageType = damage.type }
    onSave({
      customSpells: [...(character.customSpells ?? []), spell],
      spells: [...character.spells, instance],
    })
    setCustomSpellOpen(false)
  }

  function removeSpell(key: string) {
    onSave({ spells: character.spells.filter((s, index) => spellInstanceKey(s, index) !== key) })
  }

  function updateSpellDamage(key: string, patch: Partial<CharacterSpell>) {
    onSave({
      spells: character.spells.map((s, index) =>
        spellInstanceKey(s, index) === key ? { ...s, ...patch } : s,
      ),
    })
  }

  function togglePrepared(key: string) {
    onSave({
      spells: character.spells.map((s, index) =>
        spellInstanceKey(s, index) === key ? { ...s, prepared: !s.prepared } : s,
      ),
    })
  }

  function updateSpellSource(key: string, source: SpellSource | undefined) {
    if (hasSpellGrantCollision(character.spells, key, source)) return
    onSave({
      spells: character.spells.map((s, index) =>
        spellInstanceKey(s, index) === key
          ? { ...s, ...(source ? { source } : { source: undefined }) }
          : s,
      ),
    })
  }

  // Group character's spells by level, normalizing legacy slugs for lookup
  const spellsByLevel = useMemo(() => {
    const map = new Map<number, CharacterSpell[]>()
    for (const cs of character.spells) {
      const spell = spellMap[normalizeSlug(cs.slug)]
      const level = spell?.level ?? 0
      if (!map.has(level)) map.set(level, [])
      map.get(level)!.push(cs)
    }
    // Within a level: Action → Bonus Action → Reaction → Other, then name.
    for (const list of map.values()) {
      list.sort((a, b) => {
        const sa = spellMap[normalizeSlug(a.slug)]
        const sb = spellMap[normalizeSlug(b.slug)]
        const order = ACTION_ECONOMY_ORDER[normalizeCastingTime(sa?.casting_time)]
          - ACTION_ECONOMY_ORDER[normalizeCastingTime(sb?.casting_time)]
        if (order !== 0) return order
        return (sa?.name ?? normalizeSlug(a.slug)).localeCompare(sb?.name ?? normalizeSlug(b.slug))
      })
    }
    return map
  }, [character.spells, spellMap])

  // Damage / Healing / Utility filter over the list. Same classification the row
  // buttons use: a damage override or damage parse wins; else a heal parse; else
  // utility. 'all' shows everything.
  const [spellFilter, setSpellFilter] = useState<'all' | 'damage' | 'healing' | 'utility'>('all')
  function classifySpell(cs: CharacterSpell): 'damage' | 'healing' | 'utility' {
    const sp = spellMap[normalizeSlug(cs.slug)]
    const hasDamage = !!(cs.damageDice || (sp && parseSpellDamage(sp)?.dice))
    if (hasDamage) return 'damage'
    if (sp && parseSpellHeal(sp)) return 'healing'
    return 'utility'
  }
  const spellsShown = spellFilter === 'all'
    ? character.spells.length
    : character.spells.filter(cs => classifySpell(cs) === spellFilter).length

  // "Spells Known" card indicator (mirrors the creation wizard): a total
  // (cantrips + known/prepared) plus a per-level breakdown. The selected source
  // owns these limits; shared multiclass slots only govern what levels can be
  // cast/upcast. Source-less legacy spells remain visible in each class view so
  // an older character can still be reviewed and assigned explicitly per row.
  const castingAbility = resolveCastingAbility(
    selectedInfo.castingAbility ?? selectedClassRecord.spellcasting?.ability,
    derived.effectiveAbilities,
  )
  const castingMod = castingAbility ? abilityModifier(derived.effectiveAbilities[castingAbility]) : 0
  const selectedSpells = selectedSource
    ? spellsForSource(character.spells, selectedSource, casterChoices.length)
    : character.spells.filter(spell => Boolean(spell.source))
  const selectedSpellLevels = new Map<number, CharacterSpell[]>()
  for (const spell of selectedSpells) {
    const level = spellMap[normalizeSlug(spell.slug)]?.level ?? 0
    const list = selectedSpellLevels.get(level) ?? []
    list.push(spell)
    selectedSpellLevels.set(level, list)
  }
  const cantripsSelected = (selectedSpellLevels.get(0) ?? []).length
  const spellsSelected = selectedSpells.length - cantripsSelected
  // Prepared = leveled spells with the prepared flag set. Every prepared caster has
  // the toggle on the sheet; single-model casters' spells default to prepared on add,
  // so this still reads as their whole list until they unprepare something.
  const preparedCount = selectedSpells.filter(s => {
    const sp = spellMap[normalizeSlug(s.slug)]
    return (sp?.level ?? 0) > 0 && s.prepared
  }).length
  const pickerLimits = getSpellPickerLimits(selectedInfo, spellListClass, selectedClassLevel, castingMod)
  const cantripLimit = rawProfile.kind === 'none' ? 0 : pickerLimits.cantripsKnown
  const spellLimit = pickerLimits.spellLimit
  const spellLimitLabel = pickerLimits.spellLimitLabel
  // Known casters show total selected; prepared casters show the prepared count.
  // Either way the limit is a soft homebrew cap — going over just flags red.
  const spellCountShown = isPreparedCaster ? preparedCount : spellsSelected
  const overLimit = spellLimit > 0 && spellCountShown > spellLimit

  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Spellcasting
        {classRecord.spellcasting && (
          <span className="ml-2 normal-case font-normal text-muted-foreground">
            ({classRecord.spellcasting.ability} based)
          </span>
        )}
      </h2>

      {/* Spell slot tracker — casters only; a non-caster's section is just the spell list. */}
      {isCaster && (
        <>
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setBonusEditorOpen(true)}
                className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground hover:text-foreground transition-colors"
                title="Manual spell-focus override"
              >
                Spellcasting
                <Pencil className="h-3 w-3" />
              </button>
              <div className="flex gap-4 text-center">
                <div>
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Attack</p>
              <button
                onClick={() => setOpenBreakdown('attack')}
                title="What's affecting spell attack?"
                className="flex items-center gap-1 mx-auto hover:opacity-75 transition-opacity"
              >
                <span className="text-sm font-bold">{spellAttackMod >= 0 ? `+${spellAttackMod}` : `${spellAttackMod}`}</span>
                <Pencil className="h-2.5 w-2.5 text-muted-foreground" />
              </button>
              {!!character.spellBonusModifier && (
                <button
                  onClick={() => setBonusEditorOpen(true)}
                  className="text-[9px] hover:opacity-75 transition-opacity"
                  style={{ color: 'var(--color-accent-gold)' }}
                  title="Edit manual spell-focus override"
                >
                  +{character.spellBonusModifier} (manual)
                </button>
              )}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Save DC</p>
              <button
                onClick={() => setOpenBreakdown('dc')}
                title="What's affecting spell save DC?"
                className="flex items-center gap-1 mx-auto hover:opacity-75 transition-opacity"
              >
                <span className="text-sm font-bold">{selectedSpellStats?.spellSaveDC ?? derived.spellSaveDC}</span>
                <Pencil className="h-2.5 w-2.5 text-muted-foreground" />
              </button>
              {!!character.spellBonusModifier && (
                <button
                  onClick={() => setBonusEditorOpen(true)}
                  className="text-[9px] hover:opacity-75 transition-opacity"
                  style={{ color: 'var(--color-accent-gold)' }}
                  title="Edit manual spell-focus override"
                >
                  +{character.spellBonusModifier} (manual)
                </button>
              )}
                </div>
              </div>
            </div>
          </div>

          <SpellSlotTracker
            profile={profile}
            used={character.spellSlotsUsed}
            onChange={spellSlotsUsed => onSave({ spellSlotsUsed })}
          />
        </>
      )}

      {/* Class abilities — resource-backed features (Lay on Hands, Rage, Ki …), not spells */}
      <ClassAbilitiesSection
        character={character}
        abilities={classAbilities}
        featureDescriptions={featureDescriptions}
        derived={derived}
        onSave={onSave}
      />

      {/* Spell list */}
      <SelectedFeaturesSection character={character} features={classFeatures} derived={derived} profile={profile} onSave={onSave} />
      <div className="rounded-lg border border-border bg-card p-3">
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Spells Known
          </p>
          <div className="flex items-center gap-1">
            {casterChoices.length > 1 && (
              <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <span>Spellcasting class</span>
                <select
                  aria-label="Spellcasting class"
                  value={selectedCaster?.key ?? ''}
                  onChange={e => setSelectedCasterKey(e.target.value)}
                  className="max-w-36 bg-[var(--color-surface-2)] border border-border rounded px-1.5 py-1 text-[10px] text-foreground"
                >
                  {casterChoices.map(choice => (
                    <option key={choice.key} value={choice.key}>
                      {choice.className}{choice.subclassName ? ` (${choice.subclassName})` : ''} · Lv {sourceEntries.find(entry => spellSourceKey({ classSlug: entry.classSlug, subclassSlug: entry.subclassSlug ?? null }) === choice.key)?.level ?? '?'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSpellListOpen(true)}
              className="text-muted-foreground hover:text-foreground h-7 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Spell
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setCustomSpellOpen(true)}
              className="text-muted-foreground hover:text-foreground h-7 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Custom
            </Button>
          </div>
        </div>

        {/* X/Y indicator — cantrips known, then spells (Known total / Prepared count) */}
        {rawProfile.kind !== 'none' ? (
          <p className="text-xs text-muted-foreground mb-1">
            Cantrips {cantripsSelected}/{cantripLimit}
            <span className="mx-1.5">·</span>
            <span style={overLimit ? { color: 'var(--color-accent-red)' } : undefined}>
              {spellLimitLabel} {spellCountShown}{spellLimit > 0 && `/${spellLimit}`}
              {overLimit ? ' (homebrew)' : ''}
            </span>
            {selectedCaster && (
              <span className="ml-1.5">· {selectedCaster.className} Lv {selectedClassLevel}</span>
            )}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground mb-1">
            Not a spellcaster — add spells gained from items, feats, multiclassing, or homebrew.
          </p>
        )}

        {character.spells.length > 0 && (
          <div className="flex items-center gap-1 mb-1">
            {(['all', 'damage', 'healing', 'utility'] as const).map(f => (
              <button
                key={f}
                onClick={() => setSpellFilter(f)}
                aria-pressed={spellFilter === f}
                className={cn(
                  'px-2.5 py-0.5 text-[11px] rounded-md font-semibold uppercase tracking-wide transition-colors',
                  spellFilter === f ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        )}

        {character.spells.length === 0 ? (
          <p className="text-sm text-muted-foreground">No spells added yet.</p>
        ) : spellsShown === 0 ? (
          <p className="text-sm text-muted-foreground">No {spellFilter} spells in your list.</p>
        ) : (
          <div>
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(level => {
              const spells = (spellsByLevel.get(level) ?? [])
                .filter(cs => spellFilter === 'all' || classifySpell(cs) === spellFilter)
              if (!spells.length) return null
              return (
                <div key={level}>
                  <p
                    className="text-[10px] font-semibold uppercase tracking-wide py-1 mt-2 first:mt-0"
                    style={{ color: 'var(--color-accent-gold)' }}
                  >
                    {level === 0 ? 'Cantrips' : `${ORDINALS[level]} Level`}
                  </p>
                  {spells.map(cs => {
                    const instanceKey = spellInstanceKey(cs, character.spells.indexOf(cs))
                    const sp = spellMap[normalizeSlug(cs.slug)]
                    const spellLevel = sp?.level ?? 0
                    const label = sp?.name ?? normalizeSlug(cs.slug)
                    const sourceState = sourceStateForSpell(cs, sp, derived)
                    const spellStats = sourceState.stats
                    const rowSpellAttackMod = spellStats?.spellAttackBonus ?? spellAttackMod
                    const rowSpellAttackBreakdown = spellStats?.breakdowns.spellAttack ?? derived.breakdowns.spellAttack
                    // Per-character override wins; otherwise fall back to the damage
                    // auto-detected from the spell's text.
                    const catalog = sp ? parseSpellDamage(sp) : null
                    const heal = sp ? parseSpellHeal(sp) : null
                    const dmgDice = cs.damageDice ?? catalog?.dice ?? ''
                    const dmgType = cs.damageType ?? catalog?.type ?? undefined
                    const dmgPerLevel = cs.damagePerLevel ?? catalog?.perLevel ?? undefined
                    return (
                      <SpellRow
                        key={instanceKey}
                        charSpell={cs}
                        spell={sp}
                        attackRollMode={derived.attackRollState}
                        showPreparedToggle={isPreparedCaster
                          && (!cs.source || !selectedCasterKey || spellSourceKey(cs.source) === selectedCasterKey)}
                        homebrew={spellLevel > maxSlotLevel}
                        catalogDamage={catalog}
                        catalogHeal={heal}
                        onTogglePrepared={() => togglePrepared(instanceKey)}
                        onRemove={() => removeSpell(instanceKey)}
                        onHit={() => dispatch({ type: 'attack', label, modifier: rowSpellAttackMod, bonuses: rowSpellAttackBreakdown.map(s => ({ label: s.label, amount: s.amount })) })}
                        onDamage={() => dispatchDamage({
                          label,
                          baseDice: dmgDice,
                          damageBonus: derived.itemSpellDamageBonus,
                          damageType: dmgType,
                          scaling: spellLevel === 0
                            ? { kind: 'cantrip', characterLevel: character.level }
                            : { kind: 'leveled', baseLevel: spellLevel, perLevel: dmgPerLevel, maxLevel: 9 },
                        })}
                        onHeal={() => heal && dispatchDamage({
                          label,
                          baseDice: heal.dice,
                          damageBonus: heal.addsMod ? (spellStats?.castingAbilityMod ?? castingMod) : 0,
                          mode: 'heal',
                          scaling: spellLevel === 0
                            ? undefined
                            : { kind: 'leveled', baseLevel: spellLevel, perLevel: heal.perLevel ?? undefined, maxLevel: 9 },
                        })}
                        onSetDamage={patch => updateSpellDamage(instanceKey, patch)}
                        sourceChoices={sourceState.choices}
                        selectedSourceKey={sourceState.selected?.key}
                        onSourceChange={source => updateSpellSource(instanceKey, source)}
                        needsSource={sourceState.needsSource}
                      />
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </div>

      <SelectionList
        entries={[]}
        value=""
        title="Add Spell"
        open={spellListOpen}
        onClose={() => setSpellListOpen(false)}
        onSelect={addSpell}
        tabs={spellTabs}
      />

      <CustomSpellDialog
        open={customSpellOpen}
        classSlug={selectedClassRecord.slug}
        onClose={() => setCustomSpellOpen(false)}
        onCreate={createCustomSpell}
      />

      {/* Manual spell-focus override — homebrew/un-cataloged focuses only.
          Catalog focus items (Rod of the Pact Keeper, Wand of the War Mage, …)
          apply automatically at render time when equipped; leave this at 0 for them. */}
      <InfoPopup
        open={bonusEditorOpen}
        onClose={() => setBonusEditorOpen(false)}
        title="Manual Spell-Focus Override"
        description="Flat bonus to your spell attack rolls and spell save DC for a homebrew or un-cataloged focus. Catalog focus items apply automatically when equipped — leave this at 0 for them to avoid double-counting."
      >
        <StepperField
          value={character.spellBonusModifier ?? 0}
          onSave={v => onSave({ spellBonusModifier: Math.max(0, v) })}
          min={0}
          max={5}
          size="sm"
        />
        <Button onClick={() => setBonusEditorOpen(false)}>Done</Button>
      </InfoPopup>

      <StatBreakdown
        open={openBreakdown === 'attack'}
        onClose={() => setOpenBreakdown(null)}
        title="Spell Attack"
        signed
        sources={derived.breakdowns.spellAttack}
        targetKey="spellAttack"
        ledger={character.ledgerOverrides}
        onChange={next => onSave({ ledgerOverrides: next })}
      />
      <StatBreakdown
        open={openBreakdown === 'dc'}
        onClose={() => setOpenBreakdown(null)}
        title="Spell Save DC"
        sources={derived.breakdowns.spellSaveDC}
        targetKey="spellSaveDC"
        ledger={character.ledgerOverrides}
        onChange={next => onSave({ ledgerOverrides: next })}
      />
    </section>
  )
}
