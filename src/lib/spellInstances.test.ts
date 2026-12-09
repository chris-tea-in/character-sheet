import { describe, expect, it } from 'vitest'
import type { CharacterSpell } from '../types/character'
import { hasSpellGrantCollision, spellGrantKey, spellsForSource, ensureSpellInstanceIds } from './spellInstances'

describe('spell instance identity', () => {
  it('distinguishes the same spell granted by two class sources', () => {
    const wizard: CharacterSpell = {
      id: 'wizard-row', slug: 'shield', prepared: true,
      source: { classSlug: 'wizard', subclassSlug: null },
    }
    const bard: CharacterSpell = {
      id: 'bard-row', slug: 'shield', prepared: false,
      source: { classSlug: 'bard', subclassSlug: null },
    }

    expect(spellGrantKey(wizard)).not.toBe(spellGrantKey(bard))
    expect(spellsForSource([wizard, bard], wizard.source!, 2)).toEqual([wizard])
    expect(spellsForSource([wizard, bard], bard.source!, 2)).toEqual([bard])
  })

  it('preserves explicit ids and repairs missing or duplicate ids', () => {
    const rows = ensureSpellInstanceIds([
      { id: 'keep', slug: 'shield', prepared: false },
      { slug: 'shield', prepared: false },
      { id: 'keep', slug: 'magic-missile', prepared: false },
    ])
    expect(rows[0].id).toBe('keep')
    expect(rows[1].id).toBeTruthy()
    expect(rows[2].id).toBeTruthy()
    expect(new Set(rows.map(row => row.id)).size).toBe(3)
  })

  it('rejects reassigning a row to a source that already owns the slug', () => {
    const rows: CharacterSpell[] = [
      { id: 'wizard-shield', slug: 'shield', prepared: true,
        source: { classSlug: 'wizard', subclassSlug: null } },
      { id: 'bard-shield', slug: 'shield', prepared: false,
        source: { classSlug: 'bard', subclassSlug: null } },
    ]
    expect(hasSpellGrantCollision(rows, 'bard-shield', rows[0].source)).toBe(true)
    expect(hasSpellGrantCollision(rows, 'bard-shield', { classSlug: 'cleric', subclassSlug: null })).toBe(false)
  })
})
