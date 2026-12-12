import { describe, expect, it } from 'vitest'
import { defaultCharacter } from '../types/character'
import { captureLevelGains, undoLevelGains } from './levelGains'

describe('undoing one class level', () => {
  it('removes its actual gains after a reload and preserves later edits and damage', () => {
    const base = {
      ...defaultCharacter('Ash'), id: 'ash', createdAt: 1, updatedAt: 1,
      maxHp: 12, currentHp: 10, classFeatureChoices: { style: ['defense'] },
    }
    const levelUp = {
      maxHp: 19, currentHp: 17, abilities: { ...base.abilities, cha: 12 },
      spells: [{ slug: 'shield', prepared: false }], feats: ['alert'],
      classFeatureChoices: { style: ['defense', 'dueling'] },
    }
    const gains = JSON.parse(JSON.stringify(captureLevelGains(base, levelUp)))
    const later = {
      ...base, ...levelUp, maxHp: 24, currentHp: 9, abilities: { ...levelUp.abilities, cha: 13 },
      feats: ['alert', 'lucky'], featChoices: { alert: {}, lucky: {} },
      spells: [...levelUp.spells, { slug: 'light', prepared: true }],
      classFeatureChoices: { style: ['defense', 'dueling', 'archery'] },
    }
    expect(undoLevelGains(later, gains)).toMatchObject({
      maxHp: 17, currentHp: 2, abilities: { cha: 11 }, feats: ['lucky'], featChoices: { lucky: {} },
      spells: [{ slug: 'light', prepared: true }], classFeatureChoices: { style: ['defense', 'archery'] },
    })
    expect(undoLevelGains(later, gains).featChoices).not.toHaveProperty('alert')
  })
})
