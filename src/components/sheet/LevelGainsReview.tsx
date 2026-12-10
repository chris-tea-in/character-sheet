import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ABILITY_ORDER, slugToTitle } from '@/lib/characterSetup'
import { spellInstanceKey } from '@/lib/spellInstances'
import type { Character, ClassEntry, LevelGains, SkillName } from '@/types/character'

export function LevelGainsReview({ character, entry, onApply, onLevelOnly, onClose }: {
  character: Character
  entry: ClassEntry
  onApply: (gains: LevelGains) => void
  onLevelOnly: () => void
  onClose: () => void
}) {
  const [manual, setManual] = useState(false)
  const lists = [
    ['feats', 'Feats', character.feats],
    ['skills', 'Skill proficiencies', Object.entries(character.skillProficiencies)
      .filter(([, value]) => value === 'proficient').map(([skill]) => skill)],
    ['tools', 'Tool proficiencies', character.toolProficiencies],
  ] as const

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Undo {slugToTitle(entry.classSlug)} level {entry.level}</DialogTitle></DialogHeader>
      {!manual ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This level has an incomplete or ambiguous history. Remove the level while keeping all stored gains,
            or choose only the specific gains you want to remove.
          </p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="button" variant="outline" onClick={() => setManual(true)}>Choose gains to remove</Button>
            <Button type="button" onClick={onLevelOnly}>Remove level only</Button>
          </DialogFooter>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={event => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          const list = (name: string) => form.getAll(name).map(String)
          const selectedSpellIds = new Set(list('spell-row'))
          const spellGrants = character.spells.filter((spell, index) =>
            selectedSpellIds.has(spellInstanceKey(spell, index)))
          onApply({
            hp: Number(form.get('hp') ?? 0),
            abilities: Object.fromEntries(ABILITY_ORDER.map(ab => [ab, Number(form.get(ab) ?? 0)])),
            spells: spellGrants.map(spell => spell.slug), spellGrants,
            feats: list('feats'), tools: list('tools'), skills: list('skills') as SkillName[],
            features: Object.fromEntries(Object.keys(character.classFeatureChoices).map(key => [key, list('feature-' + key)])),
          })
        }}>
          <p className="text-sm text-muted-foreground">Only the values you select or enter here will be removed.</p>
          <label className="block">HP gained <input className="w-16 border rounded px-1" name="hp" type="number" min="0" required defaultValue={0} /></label>
          <fieldset><legend>Ability score increases</legend><div className="flex flex-wrap gap-2">
            {ABILITY_ORDER.map(ab => <label key={ab}>{ab.toUpperCase()} <input className="w-12 border rounded px-1" type="number" name={ab} min="0" max="2" defaultValue={0} /> </label>)}
          </div></fieldset>
          {character.spells.length > 0 && <fieldset><legend>Spells and cantrips</legend>
            {character.spells.map((spell, index) => {
              const key = spellInstanceKey(spell, index)
              const source = spell.source ? ` · ${spell.source.classSlug}${spell.source.subclassSlug ? ` (${spell.source.subclassSlug})` : ''}` : ''
              return <label key={key} className="block"><input type="checkbox" name="spell-row" value={key} /> {slugToTitle(spell.slug)}{source}</label>
            })}
          </fieldset>}
          {lists.map(([key, title, items]) => items.length > 0 && <fieldset key={key}><legend>{title}</legend>
            {items.map(item => <label key={item} className="block"><input type="checkbox" name={key} value={item} /> {slugToTitle(item)}</label>)}
          </fieldset>)}
          {Object.entries(character.classFeatureChoices).map(([group, picks]) => picks.length > 0 && <fieldset key={group}><legend>{slugToTitle(group)}</legend>
            {picks.map(pick => <label className="block" key={pick}><input type="checkbox" name={'feature-' + group} value={pick} /> {slugToTitle(pick)}</label>)}
          </fieldset>)}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setManual(false)}>Back</Button>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit">Remove selected gains</Button>
          </DialogFooter>
        </form>
      )}
    </DialogContent>
  </Dialog>
}
