import { describe, it, expect, beforeAll } from 'vitest'
import initSqlJs from 'sql.js'
import type { Database } from 'sql.js'
import { migrations } from './migrations'
import {
  insertCharacter,
  getCharacter,
  updateCharacter,
  upsertSyncedCharacter,
} from './characterRepo'
import { defaultCharacter } from '../types/character'
import { buildLevelUpSpells } from '../lib/levelUpSpells'
import type { ClassData } from '../types/data'
import type { Character, NewCharacter } from '../types/character'

// Boots a real sql.js database with every migration applied. This is the only
// place the positional INSERT/UPDATE/upsert SQL in characterRepo is exercised
// end-to-end — a column/placeholder/value misalignment throws here even though
// it type-checks. Also guards the field round-trip (INV-4 persistence).

let SQL: Awaited<ReturnType<typeof initSqlJs>>

function freshDb(): Database {
  const db = new SQL.Database()
  db.run('PRAGMA foreign_keys = ON')
  db.run('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL DEFAULT 0)')
  for (const m of migrations) m.up(db)
  return db
}

beforeAll(async () => {
  SQL = await initSqlJs()
})

describe('characterRepo round-trip', () => {
  it('saves a new multiclass level when a spell selection is repeated', () => {
    const db = freshDb()
    try {
      const fighter = { classSlug: 'fighter', subclassSlug: null, level: 5 }
      const warlock = { classSlug: 'warlock', subclassSlug: 'hexblade', level: 1 }
      const c = insertCharacter(db, { ...defaultCharacter('Multiclass'), class: 'fighter', level: 5, classes: [fighter] })
      const cls = { slug: 'warlock', levels: {}, spellcasting: { ability: 'charisma' } } as unknown as ClassData
      const spells = buildLevelUpSpells(cls, 1, ['light', 'light'], ['shield', 'shield'])
      updateCharacter(db, c.id, { level: 6, maxHp: 40, classes: [fighter, warlock], spells })
      expect(getCharacter(db, c.id)).toMatchObject({
        level: 6, maxHp: 40, class: 'fighter', classes: [fighter, warlock],
        spells: [{ slug: 'light' }, { slug: 'shield' }],
      })
    } finally { db.close() }
  })
  it('preserves learned and unresolved legacy languages across every write path (BUG-109)', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, {
      ...defaultCharacter('Languages'), languages: ['Draconic'], legacyLanguages: ['Common', 'Dwarvish'],
    })
    expect(getCharacter(db, inserted.id)!.legacyLanguages).toEqual(['Common', 'Dwarvish'])
    updateCharacter(db, inserted.id, { languages: ['Draconic', 'Dwarvish'], legacyLanguages: ['Common'] })
    expect(getCharacter(db, inserted.id)!.languages).toEqual(['Draconic', 'Dwarvish'])
    const synced = { ...inserted, legacyLanguages: ['Elvish'], updatedAt: 5 }
    upsertSyncedCharacter(db, synced, 5)
    expect(getCharacter(db, inserted.id)!.legacyLanguages).toEqual(['Elvish'])
    db.close()
  })

  it('migration 23 preserves all old languages for review without guessing their source', () => {
    const db = new SQL.Database()
    for (const migration of migrations.filter(m => m.version < 23)) migration.up(db)
    db.run(`INSERT INTO characters (id, name, languages, created_at, updated_at)
      VALUES ('old', 'Old', '["Common","Dwarvish","Draconic"]', 1, 1)`)
    migrations.find(m => m.version === 23)!.up(db)
    const migrated = getCharacter(db, 'old')!
    expect(migrated.languages).toEqual([])
    expect(migrated.legacyLanguages).toEqual(['Common', 'Dwarvish', 'Draconic'])
    db.close()
  })

  it('keeps pre-provenance spell rows readable, then persists a source after migration 24', () => {
    const db = new SQL.Database()
    for (const migration of migrations.filter(m => m.version < 24)) migration.up(db)
    db.run(`INSERT INTO characters (id, name, created_at, updated_at)
      VALUES ('old-spell-source', 'Old caster', 1, 1)`)
    db.run(`INSERT INTO character_spells (character_id, spell_slug, prepared)
      VALUES ('old-spell-source', 'shield', 0)`)

    expect(getCharacter(db, 'old-spell-source')!.spells).toEqual([
      expect.objectContaining({ slug: 'shield', prepared: false }),
    ])

    migrations.find(m => m.version === 24)!.up(db)
    const updated = updateCharacter(db, 'old-spell-source', {
      spells: [{ slug: 'shield', prepared: false, source: { classSlug: 'wizard', subclassSlug: null } }],
    })
    expect(updated.spells[0].source).toEqual({ classSlug: 'wizard', subclassSlug: null })
    expect(getCharacter(db, 'old-spell-source')!.spells[0].source)
      .toEqual({ classSlug: 'wizard', subclassSlug: null })
    db.close()
  })
  it('insertCharacter → getCharacter preserves homebrewAllWeaponsProficient', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, { ...defaultCharacter('Insert'), homebrewAllWeaponsProficient: true })
    const read = getCharacter(db, inserted.id)
    expect(read).not.toBeNull()
    expect(read!.homebrewAllWeaponsProficient).toBe(true)
    // a few unrelated fields, to catch any column shift past the new one
    expect(read!.name).toBe('Insert')
    expect(read!.armorClass).toBe(10)
    expect(read!.spellBonusModifier).toBe(0)
  })

  it('defaults the flag to false when omitted', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, defaultCharacter('Default'))
    expect(getCharacter(db, inserted.id)!.homebrewAllWeaponsProficient).toBe(false)
  })

  it('updateCharacter toggles the flag both directions', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, { ...defaultCharacter('Update'), homebrewAllWeaponsProficient: true })
    const off = updateCharacter(db, inserted.id, { homebrewAllWeaponsProficient: false })
    expect(off.homebrewAllWeaponsProficient).toBe(false)
    expect(getCharacter(db, inserted.id)!.homebrewAllWeaponsProficient).toBe(false)
    updateCharacter(db, inserted.id, { homebrewAllWeaponsProficient: true })
    expect(getCharacter(db, inserted.id)!.homebrewAllWeaponsProficient).toBe(true)
  })

  it('round-trips per-spell damage fields through character_spells', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, {
      ...defaultCharacter('Caster'),
      spells: [
        { slug: 'fire-bolt', prepared: false, damageDice: '1d10', damageType: 'fire' },
        { slug: 'fireball', prepared: true, damageDice: '8d6', damageType: 'fire', damagePerLevel: '1d6' },
        { slug: 'mage-hand', prepared: false }, // no damage → fields stay undefined
      ],
    })
    const read = getCharacter(db, inserted.id)!
    const bolt = read.spells.find(s => s.slug === 'fire-bolt')!
    const ball = read.spells.find(s => s.slug === 'fireball')!
    const hand = read.spells.find(s => s.slug === 'mage-hand')!
    expect(bolt).toMatchObject({ damageDice: '1d10', damageType: 'fire' })
    expect(bolt.damagePerLevel).toBeUndefined()
    expect(ball).toMatchObject({ damageDice: '8d6', damageType: 'fire', damagePerLevel: '1d6' })
    expect(hand.damageDice).toBeUndefined()
  })

  it('round-trips the originating class/subclass for each spell', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, {
      ...defaultCharacter('Provenance'),
      spells: [
        { slug: 'fireball', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } },
        { slug: 'bless', prepared: true, source: { classSlug: 'cleric', subclassSlug: null } },
        { slug: 'shield', prepared: false }, // legacy/ambiguous remains source-less
      ],
    })

    const read = getCharacter(db, inserted.id)!
    expect(read.spells).toHaveLength(3)
    expect(read.spells).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: 'fireball', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } }),
      expect.objectContaining({ slug: 'bless', prepared: true, source: { classSlug: 'cleric', subclassSlug: null } }),
      expect.objectContaining({ slug: 'shield', prepared: false }),
    ]))

    const updated = updateCharacter(db, inserted.id, {
      spells: read.spells.map(spell => spell.slug === 'shield'
        ? { ...spell, source: { classSlug: 'wizard', subclassSlug: null } }
        : spell),
    })
    expect(updated.spells.find(spell => spell.slug === 'shield')?.source)
      .toEqual({ classSlug: 'wizard', subclassSlug: null })
    expect(getCharacter(db, inserted.id)!.spells.find(spell => spell.slug === 'shield')?.source)
      .toEqual({ classSlug: 'wizard', subclassSlug: null })
  })

  it('round-trips two same-slug grants and keeps each row addressable', () => {
    const db = freshDb()
    const inserted = insertCharacter(db, {
      ...defaultCharacter('Dual grant'),
      spells: [
        { id: 'wizard-shield', slug: 'shield', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } },
        { id: 'bard-shield', slug: 'shield', prepared: false, source: { classSlug: 'bard', subclassSlug: null } },
      ],
    })
    const read = getCharacter(db, inserted.id)!
    expect(read.spells.map(spell => spell.id)).toEqual(['wizard-shield', 'bard-shield'])
    const edited = updateCharacter(db, inserted.id, {
      spells: read.spells.filter(spell => spell.id !== 'bard-shield'),
    })
    expect(edited.spells).toHaveLength(1)
    expect(getCharacter(db, inserted.id)!.spells[0]).toMatchObject({ id: 'wizard-shield', slug: 'shield' })
    db.close()
  })

  it('migration 25 backfills a stable id for old spell rows', () => {
    const db = new SQL.Database()
    for (const migration of migrations.filter(m => m.version < 25)) migration.up(db)
    db.run(`INSERT INTO characters (id, name, created_at, updated_at)
      VALUES ('old-row', 'Old row', 1, 1)`)
    db.run(`INSERT INTO character_spells (character_id, spell_slug, prepared)
      VALUES ('old-row', 'shield', 0)`)
    migrations.find(m => m.version === 25)!.up(db)
    const read = getCharacter(db, 'old-row')!
    expect(read.spells[0]).toMatchObject({ id: 'shield', slug: 'shield', prepared: false })
    db.close()
  })

  it('upsertSyncedCharacter mirrors the flag from a remote snapshot', () => {
    const db = freshDb()
    const full: Character = {
      ...defaultCharacter('Synced'),
      id: 'sync-1',
      createdAt: 1,
      updatedAt: 2,
      homebrewAllWeaponsProficient: true,
    }
    upsertSyncedCharacter(db, full, 2)
    const read = getCharacter(db, 'sync-1')
    expect(read!.homebrewAllWeaponsProficient).toBe(true)
    expect(read!.name).toBe('Synced')
  })
})

// ── Column-parity guard ────────────────────────────────────────────────────────
//
// Every Character field is hand-aligned across FIVE positional SQL sites
// (rowToCharacter's parse, insertCharacter, updateCharacter, and
// upsertSyncedCharacter's INSERT + its ON CONFLICT clause). Drop a field from any
// one site and it SILENTLY reverts to
// its column default on the next write — no type error, no runtime error, just a
// lost edit on sync/reload. This test sets EVERY field to a distinctive,
// non-default value and round-trips it through all three write paths; a dropped
// column makes the deepEqual fail and names the field. (legacy class/subclass/level
// are deliberately kept consistent with classes[] because update/upsert re-derive
// them from classes[0] — INV-3.)

/** A NewCharacter with every field set to a distinctive non-default value. */
function fullCharacter(): NewCharacter {
  return {
    name: 'Parity Hero',
    race: 'elf',
    subrace: 'high-elf',
    class: 'wizard',
    subclass: 'evocation',
    background: 'sage',
    level: 5,
    classes: [{ classSlug: 'wizard', subclassSlug: 'evocation', level: 5 }],
    xp: 6500,
    progressionType: 'xp',
    alignment: 'chaotic-good',
    languages: ['common', 'elvish'],
    legacyLanguages: ['Dwarvish'],
    backstory: 'Raised in a hidden tower.',
    abilities: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 13 },
    raceAsiChoices: ['int', 'dex'],
    maxHp: 32,
    currentHp: 28,
    tempHp: 5,
    armorClass: 15,
    speed: 35,
    initiativeBonus: 2,
    spellBonusModifier: 1,
    homebrewAllWeaponsProficient: true,
    deathSaves: { successes: 1, failures: 2 },
    hitDiceUsed: 3,
    hitDiceUsedByClass: { wizard: 3 },
    inspiration: true,
    conditions: { active: ['poisoned', 'prone'], exhaustion: 2 },
    skillProficiencies: { arcana: 'expertise', history: 'proficient' },
    savingThrowProficiencies: ['int', 'wis'],
    ledgerOverrides: {
      disabled: ['item:belt-of-dwarvenkind:con'],
      overrides: { 'feat:lucky:speed': 5 },
      custom: { speed: [{ id: 'custom:1', label: 'Mount', amount: 10 }] },
      customAdvDis: [{ id: 'g1', label: 'Blessed', target: 'save', ability: 'dex', mode: 'adv' }],
    },
    spells: [{
      id: 'parity-fireball',
      slug: 'fireball', prepared: true,
      source: { classSlug: 'wizard', subclassSlug: 'evocation' },
      damageDice: '8d6', damageType: 'fire', damagePerLevel: '1d6',
    }],
    spellSlotsUsed: { 1: 2, 3: 1 },
    personalityTraits: 'Endlessly curious.',
    ideals: 'Knowledge above all.',
    bonds: 'My tower and its library.',
    flaws: 'Arrogant about my intellect.',
    notes: 'Owes a favor to the archmage.',
    equipment: [{ id: 'eq-1', name: 'Spellbook', quantity: 1, equipped: true, notes: 'leather-bound' }],
    currency: { cp: 1, sp: 2, ep: 3, gp: 4, pp: 5 },
    feats: ['skilled'],
    featChoices: { skilled: { skillChoices: ['arcana', 'history', 'nature'] } },
    toolProficiencies: ["Alchemist's Supplies"],
    classFeatureChoices: { 'wizard:arcane-tradition': ['evocation'] },
    featureResourcesUsed: { 'wizard:arcane-recovery': 1 },
    customWeapons: [{
      name: 'Custom Blade', category: 'weapon', weapon_type: 'Martial Melee',
      damage_dice: '1d8', damage_type: 'slashing', properties: ['Finesse'], bonus: 1,
    }],
    customArmor: [{
      name: 'Custom Plate', category: 'armor', armor_type: 'Heavy',
      ac_formula: '18', stealth_disadvantage: true, strength_requirement: 15,
    }],
    customFeats: [{ name: 'Custom Feat', slug: 'custom-feat', prerequisites: [], description: 'Grants a thing.' }],
    customItems: [{
      name: 'Custom Orb', category: 'wondrous_item', rarity: 'Rare', attunement: true,
      source: 'Custom', description: 'A glowing orb.',
    }],
    customSpells: [{
      name: 'Custom Bolt', slug: 'custom:bolt', level: 1, school: 'evocation',
      casting_time: '1 action', range: '120 feet',
      components: { verbal: true, somatic: true, material: false, material_text: null },
      duration: 'Instantaneous', concentration: false, ritual: false,
      description: 'Hurls a bolt that regains nothing.', at_higher_levels: null, classes: ['wizard'],
    }],
    customTools: [{ name: 'Custom Kit', category: 'tool', tool_category: 'Other', cost: null, weight: null }],
    customRaces: [{
      name: 'Custom Folk', slug: 'custom-folk', description: 'A homebrew people.',
      base: {
        ability_score_increases: { con: 2 }, asi_choices: [], speed: 30, size: 'Medium',
        languages: ['common'], senses: {}, proficiencies: [], traits: { Lucky: 'Reroll 1s.' },
      },
      subraces: [],
    }],
    campaignId: 'camp-123',
    disguiseClass: true,
    disguiseAs: 'bard',
    sheetPrivacy: { name: true, class: true },
  }
}

/** Strip the id/timestamps so the persisted payload can be compared field-for-field. */
function asNew(c: Character): NewCharacter {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = c
  return rest
}

describe('characterRepo — full column parity (all 4 positional SQL lists)', () => {
  it('insertCharacter persists every field', () => {
    const db = freshDb()
    const expected = fullCharacter()
    const inserted = insertCharacter(db, expected)
    expect(asNew(getCharacter(db, inserted.id)!)).toEqual(expected)
  })

  it('updateCharacter persists every field', () => {
    const db = freshDb()
    const expected = fullCharacter()
    const inserted = insertCharacter(db, defaultCharacter('Stub'))
    updateCharacter(db, inserted.id, expected)
    expect(asNew(getCharacter(db, inserted.id)!)).toEqual(expected)
  })

  it('upsertSyncedCharacter persists every field', () => {
    const db = freshDb()
    const expected = fullCharacter()
    upsertSyncedCharacter(db, { ...expected, id: 'parity-1', createdAt: 1, updatedAt: 2 }, 2)
    expect(asNew(getCharacter(db, 'parity-1')!)).toEqual(expected)
  })
})
