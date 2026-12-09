import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:5173'
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const readJson = (file) => JSON.parse(readFileSync(join(repo, file), 'utf8'))
const base = readJson('.agents/skills/verify/drivers/verify-dummy.json').character
const classes = readJson('public/data/classes.json')
const subclasses = readJson('public/data/subclasses.json')
const abilitiesByLevel = readJson('public/data/class-abilities.json')
const byClass = Object.values(subclasses).reduce((map, entry) => {
  ;(map[entry.classSlug] ??= []).push(entry)
  return map
}, {})
const classAbilities = Object.values(abilitiesByLevel).flat()
const selectedClasses = process.env.ONLY_CLASS
  ? [classes[process.env.ONLY_CLASS]].filter(Boolean)
  : Object.values(classes)

const results = []
const writeResult = (row) => {
  results.push(row)
  console.log(JSON.stringify(row))
}

function makeCharacter(name, target, preLevel, addNew) {
  const primary = addNew ? { classSlug: 'fighter', subclassSlug: null, level: 1 } : target
  const entries = !addNew
    ? [{ classSlug: target.classSlug, subclassSlug: null, level: preLevel,
        levelGains: Object.fromEntries(Array.from({ length: preLevel - 1 }, (_, i) => [i + 1, {}])) }]
    : [{ classSlug: 'fighter', subclassSlug: null, level: 1, levelGains: { 1: {} } }]
  return {
    ...structuredClone(base), name,
    class: primary.classSlug, subclass: null,
    level: entries.reduce((sum, entry) => sum + entry.level, 0), classes: entries,
    abilities: { str: 14, dex: 14, con: 14, int: 14, wis: 14, cha: 14 },
    maxHp: 10, currentHp: 10, hitDiceUsed: 0,
    hitDiceUsedByClass: Object.fromEntries(entries.map(entry => [entry.classSlug, 0])),
    spells: [], spellSlotsUsed: {},
  }
}

async function dismissWhatsNew(page) {
  try {
    const button = page.getByRole('button', { name: 'Got it' })
    await button.waitFor({ state: 'visible', timeout: 5000 })
    await button.click()
  } catch { /* no onboarding modal */ }
}

async function importCharacter(page, character) {
  await page.goto(`${BASE_URL}/`)
  await page.waitForLoadState('domcontentloaded')
  await dismissWhatsNew(page)
  await page.getByRole('button', { name: 'Data' }).click()
  await page.locator('input[accept=".json"]').setInputFiles({
    name: 'step-10.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 2, type: 'dnd-character', character })),
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await page.getByText(character.name, { exact: true }).first().click()
  await page.waitForURL('**/character/**')
  await page.getByRole('tab', { name: 'Character' }).click()
  await page.getByText('Identity', { exact: true }).waitFor()
}

function identityText(page) {
  return page.locator('#sheet-panel-character').innerText()
}

async function pickExistingClass(page, className) {
  const chooser = page.getByRole('dialog').filter({ hasText: 'Which class gains a level?' }).last()
  await chooser.getByRole('button').filter({ hasText: className }).first().click()
}

async function pickNewClass(page, className) {
  const chooser = page.getByRole('dialog').filter({ hasText: 'Which class gains a level?' }).last()
  await chooser.getByRole('button', { name: /Add new class/ }).click()
  const list = page.getByRole('dialog').filter({ hasText: 'Add New Class' }).last()
  await list.getByRole('button').filter({ hasText: className }).first().click()
  const detail = page.getByRole('dialog').filter({ hasText: className }).last()
  await detail.getByRole('button', { name: 'Select', exact: true }).click()
}

async function chooseSubclass(page, className, subclassName) {
  const levelDialog = page.getByRole('dialog').filter({ hasText: /Level \d+!/ }).last()
  await levelDialog.getByRole('button', { name: 'Choose Subclass', exact: true }).click()
  const list = page.getByRole('dialog').filter({ hasText: `Choose ${className} Subclass` }).last()
  await list.getByRole('button').filter({ hasText: subclassName }).first().click()
  const detail = page.getByRole('dialog').filter({ hasText: subclassName }).last()
  await detail.getByRole('button', { name: 'Select', exact: true }).click()
}

async function setHpAndApply(page, newLevel) {
  const levelDialog = page.getByRole('dialog').filter({ hasText: `Level ${newLevel}!` }).last()
  const hitPoints = levelDialog.getByText('Hit Points', { exact: true }).locator('xpath=..')
  await hitPoints.getByRole('button', { name: '+' }).click()
  await levelDialog.getByRole('button', { name: /^Level Up/ }).last().click()
  await levelDialog.waitFor({ state: 'detached' }).catch(() => {})
  await page.waitForTimeout(350)
}

async function visibleChecks(page, cls, sample, level, row) {
  await page.getByRole('tab', { name: 'Character' }).click()
  const identity = await identityText(page)
  row.saved = identity.includes(cls.name) && identity.includes(sample.name.split(':').pop().trim())
  row.feature = identity.includes(cls.levels[String(level)]?.features?.[0] ?? '')

  await page.getByRole('tab', { name: 'Combat' }).click()
  const combat = await page.locator('#sheet-panel-combat').innerText()
  const maxHp = Number(combat.match(/MAX\s+HP\s+−\s+(\d+)/)?.[1] ?? NaN)
  const dieSides = Number(cls.hit_die.replace(/\D/g, ''))
  row.hpExpected = base.maxHp + Math.floor(dieSides / 2) + 2 + 2
  row.hp = maxHp === row.hpExpected
  row.hitDie = combat.includes(cls.hit_die)

  const spellSource = !!cls.spellcasting || !!sample.spellcasting
  const resource = classAbilities
    .filter(ability => ability.source?.classSlug === cls.slug && ability.level <= level)
    .map(ability => ability.name)[0]
  await page.getByRole('tab', { name: 'Spells' }).click()
  const spells = await page.locator('#sheet-panel-spells').innerText()
  row.spellOrResource = spellSource
    ? /(Spell Slots|Spells Known|Prepared|Cantrips|Spellcasting)/.test(spells)
    : resource ? spells.includes(resource) : true
  return { spellSource, resource }
}

async function undoAndCheck(page, cls, sample, preLevel, row, addNew) {
  await page.getByRole('tab', { name: 'Character' }).click()
  const levelRow = page.getByText('Level', { exact: true }).last().locator('xpath=..')
  await levelRow.getByRole('button', { name: '−' }).click()
  const chooser = page.getByRole('dialog').filter({ hasText: 'Level Down — Choose Class' }).last()
  if (await chooser.count()) {
    await chooser.getByRole('button').filter({ hasText: cls.name }).first().click()
  }
  await page.waitForTimeout(400)
  const afterUndo = await identityText(page)
  const subName = sample.name.split(':').pop().trim()
  row.undo = addNew
    ? !afterUndo.includes(cls.name)
    : afterUndo.includes(cls.name) && !afterUndo.includes(subName)
  await page.reload()
  await page.getByRole('tab', { name: 'Character' }).click()
  const afterReload = await identityText(page)
  row.undoReload = addNew
    ? !afterReload.includes(cls.name)
    : afterReload.includes(cls.name) && !afterReload.includes(subName)
}

const browser = await chromium.launch()
for (const cls of selectedClasses) {
  const sample = (byClass[cls.slug] ?? [])[0]
  const unlock = sample?.choiceLevel ?? 1
  const preLevel = Math.max(1, unlock - 1)
  const row = {
    classSlug: cls.slug,
    className: cls.name,
    subclass: sample?.name?.split(':').pop()?.trim() ?? null,
    unlock,
    preLevel,
  }
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  const runtimeErrors = []
  page.on('pageerror', error => runtimeErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Storage is not persistent|Failed to load resource|api\//i.test(message.text())) {
      runtimeErrors.push(message.text())
    }
  })
  try {
    await importCharacter(page, makeCharacter(`Step 10 ${cls.slug}`, { classSlug: cls.slug, subclassSlug: null, level: preLevel }, preLevel, unlock === 1))
    const levelRow = page.getByText('Level', { exact: true }).last().locator('xpath=..')
    await levelRow.getByRole('button', { name: '+' }).click()
    if (unlock === 1) await pickNewClass(page, cls.name)
    else await pickExistingClass(page, cls.name)
    await chooseSubclass(page, cls.name, row.subclass)
    await setHpAndApply(page, unlock)
    await page.getByRole('tab', { name: 'Character' }).click()
    await page.getByText('Identity', { exact: true }).waitFor()
    await visibleChecks(page, cls, sample, unlock, row)
    await page.reload()
    await page.getByRole('tab', { name: 'Character' }).click()
    const reloadIdentity = await identityText(page)
    row.reload = reloadIdentity.includes(cls.name) && reloadIdentity.includes(row.subclass)
    await undoAndCheck(page, cls, sample, preLevel, row, unlock === 1)
    row.runtimeErrors = runtimeErrors
  } catch (error) {
    row.error = String(error).slice(0, 400)
    row.runtimeErrors = runtimeErrors
  } finally {
    await context.close()
  }
  writeResult(row)
}
await browser.close()
console.log('STEP10_SUMMARY', JSON.stringify(results))
const failed = results.filter(row => row.error || row.runtimeErrors?.length || !row.saved || !row.feature || !row.hp || !row.hitDie || !row.spellOrResource || !row.reload || !row.undo || !row.undoReload)
process.exitCode = failed.length > 0 ? 1 : 0
