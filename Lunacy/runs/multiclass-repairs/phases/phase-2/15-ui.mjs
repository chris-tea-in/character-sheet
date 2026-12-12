import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createServer } from 'vite'

const DEV_PORT = Number(process.env.DEV_PORT ?? '5199')
const BASE_URL = process.env.BASE_URL ?? `http://127.0.0.1:${DEV_PORT}`
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const base = JSON.parse(readFileSync(join(repo, '.agents/skills/verify/drivers/verify-dummy.json'), 'utf8')).character
const results = []
const check = (label, ok, detail = '') => {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${label}${detail ? ` | ${detail}` : ''}`)
}

function seed(name, levelGains, overrides = {}) {
  return {
    ...structuredClone(base), name,
    class: 'wizard', subclass: null, level: 2,
    classes: [{ classSlug: 'wizard', subclassSlug: null, level: 2, levelGains }],
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    maxHp: 20, currentHp: 7, spells: [], spellSlotsUsed: {}, hitDiceUsedByClass: { fighter: 0 },
    ...overrides,
  }
}

async function dismissWhatsNew(page) {
  try {
    const gotIt = page.getByRole('button', { name: 'Got it' })
    await gotIt.waitFor({ state: 'visible', timeout: 2500 })
    await gotIt.click()
  } catch { /* no onboarding modal */ }
}

async function importCharacter(page, character) {
  await page.goto(`${BASE_URL}/`)
  await page.waitForLoadState('domcontentloaded')
  await dismissWhatsNew(page)
  await page.getByRole('button', { name: 'Data' }).click()
  await page.locator('input[accept=".json"]').setInputFiles({
    name: 'step-15.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 2, type: 'dnd-character', character })),
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await page.getByText(character.name, { exact: true }).first().click()
  await page.waitForURL('**/character/**')
  await page.getByRole('tab', { name: 'Character' }).click()
  await page.getByText('Identity', { exact: true }).waitFor()
}

function levelRow(page) {
  return page.getByText('Level', { exact: true }).last().locator('xpath=..')
}

async function openLevelDown(page, className = 'Wizard') {
  await levelRow(page).getByRole('button', { name: '−' }).click()
  const reviewTitle = new RegExp(`Undo ${className} level (?:1|2)`)
  const chooser = page.getByRole('dialog').filter({ hasText: 'Which class loses a level?' }).last()
  if (await chooser.count()) {
    await chooser.getByRole('button').filter({ hasText: className }).click()
    return page.getByRole('dialog').filter({ hasText: reviewTitle }).last()
  }
  return page.getByRole('dialog').filter({ hasText: reviewTitle }).last()
}

async function exportFromList(page, name) {
  await page.goto(`${BASE_URL}/`)
  await page.getByRole('button', { name: 'Data' }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: 'Import / Export' }).last()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByText(name, { exact: true }).locator('xpath=..').getByRole('button', { name: 'Export', exact: true }).click()
  const payload = JSON.parse(readFileSync(await (await downloadPromise).path(), 'utf8'))
  await dialog.getByRole('button', { name: 'Close' }).last().click()
  return payload.character
}

async function runFallback() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Storage is not persistent|Failed to load resource|api\//i.test(message.text())) errors.push(message.text())
  })
  try {
    const spell = { id: 'manual-shield', slug: 'shield', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } }
    const fallbackCharacter = seed('Step 15 fallback', { 1: {}, 2: { needsReview: true } }, { spells: [spell] })
    await importCharacter(page, fallbackCharacter)
    const review = await openLevelDown(page)
    check('fallback review offers level-only primary', await review.getByRole('button', { name: 'Remove level only' }).count() === 1)
    await review.getByRole('button', { name: 'Cancel' }).click()
    const cancelled = await page.locator('#sheet-panel-character').innerText()
    check('cancel keeps class level', /Level\s+−\s+2/.test(cancelled), cancelled.replace(/\s+/g, ' ').slice(0, 220))
    const reviewAgain = await openLevelDown(page)
    await reviewAgain.getByRole('button', { name: 'Remove level only' }).click()
    await page.getByText('Wizard 1', { exact: true }).first().waitFor()
    await page.getByRole('tab', { name: 'Combat' }).click()
    const combatAfter = await page.locator('#sheet-panel-combat').innerText()
    await page.getByRole('tab', { name: 'Spells' }).click()
    const spellsAfter = await page.locator('#sheet-panel-spells').innerText()
    const shieldAfter = await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Shield', exact: true }).count()
    check('level-only fallback preserves HP and spell ownership', /MAX HP\s+−\s+20/.test(combatAfter) && /CURRENT HP\s+−\s+7/.test(combatAfter) && shieldAfter === 1, `${combatAfter.replace(/\s+/g, ' ').slice(0, 180)} | shield=${shieldAfter}`)
    await page.reload()
    await page.getByRole('tab', { name: 'Character' }).click()
    const reloaded = await page.locator('#sheet-panel-character').innerText()
    await page.getByRole('tab', { name: 'Combat' }).click()
    const combatReload = await page.locator('#sheet-panel-combat').innerText()
    await page.getByRole('tab', { name: 'Spells' }).click()
    await page.waitForTimeout(500)
    const spellsReload = await page.locator('#sheet-panel-spells').innerText()
    const shieldReload = await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Shield', exact: true }).count()
    check('level-only fallback survives reload', /Level\s+−\s+1/.test(reloaded) && /MAX HP\s+−\s+20/.test(combatReload) && shieldReload === 1, `${reloaded.replace(/\s+/g, ' ').slice(0, 140)} | ${combatReload.replace(/\s+/g, ' ').slice(0, 140)} | shield=${shieldReload}`)

    await page.goto(`${BASE_URL}/`)
    await page.getByRole('button', { name: 'Data' }).click()
    const dataDialog = page.getByRole('dialog').filter({ hasText: 'Import / Export' }).last()
    const downloadPromise = page.waitForEvent('download')
    await dataDialog.getByText(fallbackCharacter.name, { exact: true }).locator('xpath=..').getByRole('button', { name: 'Export', exact: true }).click()
    const download = await downloadPromise
    const exported = JSON.parse(readFileSync(await download.path(), 'utf8'))
    check('fallback export retains level-only data', exported.character.classes[0].level === 1 && exported.character.maxHp === 20 && exported.character.spells.length === 1)
  } catch (error) {
    check('fallback UI harness', false, String(error).slice(0, 300))
  } finally {
    if (errors.length) check('fallback browser errors', false, errors.join(' | ').slice(0, 300))
    await context.close()
  }
}

async function runManual() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  try {
    const spell = { id: 'manual-shield', slug: 'shield', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } }
    await importCharacter(page, seed('Step 15 manual', { 1: {}, 2: { hp: 5 } }, { spells: [spell] }))
    const review = await openLevelDown(page)
    await review.getByRole('button', { name: 'Choose gains to remove' }).click()
    const form = page.getByRole('dialog').filter({ hasText: 'Only the values you select' }).last()
    check('manual route starts with no spell removals selected', await form.locator('input[name="spell-row"]:checked').count() === 0)
    await form.locator('input[name="spell-row"]').check()
    await form.getByRole('button', { name: 'Remove selected gains' }).click()
    await page.getByText('Wizard 1', { exact: true }).first().waitFor()
    await page.getByRole('tab', { name: 'Combat' }).click()
    const combatAfter = await page.locator('#sheet-panel-combat').innerText()
    await page.getByRole('tab', { name: 'Spells' }).click()
    const spellsAfter = await page.locator('#sheet-panel-spells').innerText()
    const shieldAfter = await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Shield', exact: true }).count()
    check('manual route removes only explicitly selected spell', /MAX HP\s+−\s+20/.test(combatAfter) && /CURRENT HP\s+−\s+7/.test(combatAfter) && shieldAfter === 0, `${combatAfter.replace(/\s+/g, ' ').slice(0, 180)} | shield=${shieldAfter}`)
  } catch (error) {
    check('manual UI harness', false, String(error).slice(0, 300))
  } finally {
    await context.close()
  }
}

async function runLegacySubclassAndLastClass() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  try {
    const legacy = seed('Step 15 legacy subclass', { 1: {}, 2: {} }, {
      subclass: 'school-of-abjuration',
      classes: [{ classSlug: 'wizard', subclassSlug: 'school-of-abjuration', level: 2, levelGains: { 1: {}, 2: {} } }],
    })
    await importCharacter(page, legacy)
    const review = await openLevelDown(page)
    await review.getByRole('button', { name: 'Remove level only' }).click()
    await page.getByText('Wizard 1', { exact: true }).first().waitFor()
    await page.goto(`${BASE_URL}/`)
    await page.getByRole('button', { name: 'Data' }).click()
    const dataDialog = page.getByRole('dialog').filter({ hasText: 'Import / Export' }).last()
    const downloadPromise = page.waitForEvent('download')
    await dataDialog.getByText(legacy.name, { exact: true }).locator('xpath=..').getByRole('button', { name: 'Export', exact: true }).click()
    const exported = JSON.parse(readFileSync(await (await downloadPromise).path(), 'utf8'))
    check('legacy level-only decrement preserves surviving subclass', exported.character.classes[0].level === 1 && exported.character.classes[0].subclassSlug === 'school-of-abjuration')

    await dataDialog.getByRole('button', { name: 'Close' }).last().click()
    await page.getByText(legacy.name, { exact: true }).first().click()
    await page.waitForURL('**/character/**')
    await page.getByRole('tab', { name: 'Character' }).click()
    await levelRow(page).getByRole('button', { name: '−' }).click()
    const chooser = page.getByRole('dialog').filter({ hasText: 'Which class loses a level?' }).last()
    await chooser.getByRole('button').filter({ hasText: 'Wizard' }).click()
    const finalReview = page.getByRole('dialog').filter({ hasText: 'Undo Wizard level 1' }).last()
    await finalReview.getByRole('button', { name: 'Remove level only' }).click()
    await page.getByText('Choose class…', { exact: true }).first().waitFor()
    const finalCharacter = await exportFromList(page, legacy.name)
    check('last class level removes class identity', finalCharacter.class === '' && finalCharacter.subclass === null
      && finalCharacter.classes.every(entry => entry.classSlug === '' && entry.subclassSlug === null))
  } catch (error) {
    check('legacy subclass/final class harness', false, String(error).slice(0, 300))
  } finally {
    await context.close()
  }
}

async function runPrimaryLegacyPreservation() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  try {
    const wizardSpell = { id: 'fighter-primary-row', slug: 'shield', prepared: true, source: { classSlug: 'fighter', subclassSlug: null } }
    const bardSpell = { id: 'bard-secondary-row', slug: 'healing-word', prepared: true, source: { classSlug: 'bard', subclassSlug: null } }
    const character = {
      ...structuredClone(base), name: 'Step 15 primary legacy preservation',
      class: 'fighter', subclass: null, level: 2,
      classes: [
        { classSlug: 'fighter', subclassSlug: null, level: 1, levelGains: { 1: {} } },
        { classSlug: 'bard', subclassSlug: null, level: 1, levelGains: { 1: {} } },
      ],
      maxHp: 20, currentHp: 7, spells: [wizardSpell, bardSpell],
      hitDiceUsedByClass: { fighter: 1, bard: 1 },
      classFeatureChoices: { 'fighter:fighting-style': ['defense'] },
      featureResourcesUsed: { 'ability:fighter:second-wind': 1, 'custom:keep': 2 },
      savingThrowProficiencies: ['str', 'con'],
      spellSlotsUsed: { 1: 1, 2: 2 },
    }
    await importCharacter(page, character)
    const before = await exportFromList(page, character.name)
    await page.getByText(character.name, { exact: true }).first().click()
    await page.waitForURL('**/character/**')
    await page.getByRole('tab', { name: 'Character' }).click()
    const review = await openLevelDown(page, 'Fighter')
    await review.getByRole('button', { name: 'Remove level only' }).click()
    // Bard 1 already existed before the click. Wait for the removed class
    // to disappear before navigating away from the asynchronous save.
    await page.getByText('Fighter 1', { exact: true }).first().waitFor({ state: 'hidden' })
    await levelRow(page).getByText('1', { exact: true }).waitFor()
    const after = await exportFromList(page, character.name)
    const same = (key) => JSON.stringify(after[key]) === JSON.stringify(before[key])
    check('primary legacy removal preserves HP and explicit spell ownership', after.maxHp === before.maxHp && after.currentHp === before.currentHp && same('spells'))
    check('primary legacy removal preserves choices, saves, counters and slots', same('classFeatureChoices') && same('savingThrowProficiencies') && same('featureResourcesUsed') && same('hitDiceUsedByClass') && same('spellSlotsUsed'))
    check('primary legacy removal updates only class structure', after.class === 'bard' && after.classes.length === 1 && after.classes[0].classSlug === 'bard' && after.classes[0].level === 1)
  } catch (error) {
    check('primary legacy preservation harness', false, String(error).slice(0, 300))
  } finally {
    await context.close()
  }
}

async function runAutomatic() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  try {
    const spell = { id: 'wizard-shield', slug: 'shield', prepared: true, source: { classSlug: 'wizard', subclassSlug: null } }
    const complete = { hp: 5, abilities: {}, features: {}, spells: ['shield'], spellGrants: [spell], feats: [] }
    await importCharacter(page, seed('Step 15 automatic', { 1: {}, 2: complete }, { abilities: { str: 11, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, spells: [spell] }))
    await openLevelDown(page)
    await page.getByText('Wizard 1', { exact: true }).first().waitFor()
    await page.getByRole('tab', { name: 'Combat' }).click()
    const combatAfter = await page.locator('#sheet-panel-combat').innerText()
    await page.getByRole('tab', { name: 'Spells' }).click()
    const spellsAfter = await page.locator('#sheet-panel-spells').innerText()
    const shieldAfter = await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Shield', exact: true }).count()
    check('complete history auto-undo removes recorded HP and spell', /MAX HP\s+−\s+15/.test(combatAfter) && /CURRENT HP\s+−\s+2/.test(combatAfter) && shieldAfter === 0, `${combatAfter.replace(/\s+/g, ' ').slice(0, 180)} | shield=${shieldAfter}`)
    await page.reload()
    await page.getByRole('tab', { name: 'Character' }).click()
    const reloaded = await page.locator('#sheet-panel-character').innerText()
    await page.getByRole('tab', { name: 'Combat' }).click()
    const combatReload = await page.locator('#sheet-panel-combat').innerText()
    await page.getByRole('tab', { name: 'Spells' }).click()
    const spellsReload = await page.locator('#sheet-panel-spells').innerText()
    const shieldReload = await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Shield', exact: true }).count()
    check('automatic rollback survives reload', /Level\s+−\s+1/.test(reloaded) && /MAX HP\s+−\s+15/.test(combatReload) && shieldReload === 0, `${reloaded.replace(/\s+/g, ' ').slice(0, 140)} | ${combatReload.replace(/\s+/g, ' ').slice(0, 140)} | shield=${shieldReload}`)
  } catch (error) {
    check('automatic UI harness', false, String(error).slice(0, 300))
  } finally {
    await context.close()
  }
}

let devServer
let browser
try {
  if (!process.env.BASE_URL) {
    devServer = await createServer({
      root: repo,
      server: { host: '127.0.0.1', port: DEV_PORT, strictPort: true },
      logLevel: 'error',
    })
    await devServer.listen()
  }
  browser = await chromium.launch()
  await runFallback()
  await runManual()
  await runLegacySubclassAndLastClass()
  await runPrimaryLegacyPreservation()
  await runAutomatic()
} finally {
  if (browser) await browser.close()
  if (devServer) await devServer.close()
}
console.log('STEP15_SUMMARY', JSON.stringify(results))
process.exitCode = results.some(result => !result.ok) ? 1 : 0
