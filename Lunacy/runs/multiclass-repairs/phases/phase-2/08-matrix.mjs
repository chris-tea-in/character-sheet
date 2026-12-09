import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:5173'
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const base = JSON.parse(readFileSync(join(repo, '.agents/skills/verify/drivers/verify-dummy.json'), 'utf8')).character
const classes = JSON.parse(readFileSync(join(repo, 'public/data/classes.json'), 'utf8'))
const subclasses = JSON.parse(readFileSync(join(repo, 'public/data/subclasses.json'), 'utf8'))
const byClass = Object.values(subclasses).reduce((map, entry) => {
  ;(map[entry.classSlug] ??= []).push(entry)
  return map
}, {})

const results = []
const record = (row) => { results.push(row); console.log(JSON.stringify(row)) }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } })
page.setDefaultTimeout(12000)

async function dismissWhatsNew() {
  try {
    const button = page.getByRole('button', { name: 'Got it' })
    await button.waitFor({ state: 'visible', timeout: 5000 })
    await button.click()
  } catch { /* no onboarding modal */ }
}

async function importCharacter(character) {
  await page.goto(`${BASE_URL}/`)
  await page.waitForLoadState('domcontentloaded')
  await dismissWhatsNew()
  await page.getByRole('button', { name: 'Data' }).click()
  const payload = JSON.stringify({ version: 2, type: 'dnd-character', character })
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: 'matrix.json', mimeType: 'application/json', buffer: Buffer.from(payload),
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await page.getByText(character.name, { exact: true }).first().click()
  await page.waitForURL('**/character/**')
  await page.getByRole('tab', { name: 'Character' }).click()
  await page.getByText('Identity', { exact: true }).waitFor()
}

for (const cls of Object.values(classes)) {
  const sample = (byClass[cls.slug] ?? [])[0]
  const name = `Matrix ${cls.slug}`
  const level = 3
  const levelGains = { 1: {}, 2: {}, 3: {} }
  const character = {
    ...structuredClone(base), name,
    class: cls.slug, subclass: sample?.subclassSlug ?? null, level,
    classes: [{ classSlug: cls.slug, subclassSlug: sample?.subclassSlug ?? null, level, levelGains }],
    abilities: { str: 12, dex: 12, con: 12, int: 14, wis: 12, cha: 14 },
    maxHp: 20, currentHp: 20, hitDiceUsed: 0,
    hitDiceUsedByClass: { [cls.slug]: 0 }, spells: [], spellSlotsUsed: {},
  }
  const row = {
    classSlug: cls.slug, className: cls.name, hitDie: cls.hit_die,
    subclassSlug: sample?.subclassSlug ?? null,
    subclassName: sample?.name?.split(':').pop()?.trim() ?? null,
    subclassChoiceLevel: sample?.choiceLevel ?? null,
  }
  try {
    await importCharacter(character)
    row.initial = await page.getByText(cls.name, { exact: true }).count() > 0
      && (!sample || await page.getByText(row.subclassName, { exact: true }).count() > 0)
    await page.getByRole('tab', { name: 'Combat' }).click()
    row.hitDieVisible = (await page.locator('#sheet-panel-combat').innerText()).includes(cls.hit_die)
    await page.getByRole('tab', { name: 'Character' }).click()
    await page.reload()
    await page.getByText('Identity', { exact: true }).waitFor()
    row.reload = await page.getByText(cls.name, { exact: true }).count() > 0
      && (!sample || await page.getByText(row.subclassName, { exact: true }).count() > 0)

    const levelRow = page.getByText('Level', { exact: true }).last().locator('xpath=..')
    for (let i = 0; i < 3; i++) {
      await levelRow.getByRole('button', { name: '−' }).click()
      await page.waitForTimeout(200)
    }
    await page.getByRole('button', { name: 'Remove class' }).click()
    await page.waitForTimeout(500)
    row.remove = await page.getByText('Choose class…', { exact: true }).count() > 0
    await page.reload()
    await page.getByText('Identity', { exact: true }).waitFor()
    row.removeReload = await page.getByText('Choose class…', { exact: true }).count() > 0
  } catch (error) {
    row.error = String(error).slice(0, 300)
  }
  record(row)
}

await browser.close()
console.log('MATRIX_SUMMARY', JSON.stringify(results))
process.exitCode = results.some(row => !!row.error || !row.initial || !row.reload || !row.hitDieVisible || !row.remove || !row.removeReload) ? 1 : 0
