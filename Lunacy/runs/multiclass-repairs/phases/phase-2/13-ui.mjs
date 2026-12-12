import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createServer } from 'vite'

const DEV_PORT = Number(process.env.DEV_PORT ?? '5198')
const BASE_URL = process.env.BASE_URL ?? `http://127.0.0.1:${DEV_PORT}`
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const base = JSON.parse(readFileSync(join(repo, '.agents/skills/verify/drivers/verify-dummy.json'), 'utf8')).character
const results = []
const check = (label, ok, detail = '') => {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${label}${detail ? ` | ${detail}` : ''}`)
}

function fighterLevel3(name, spells = []) {
  return {
    ...structuredClone(base), name,
    class: 'fighter', subclass: null, level: 3,
    classes: [{ classSlug: 'fighter', subclassSlug: null, level: 3,
      levelGains: { 1: {}, 2: {}, 3: {} } }],
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    maxHp: 10, currentHp: 10, spells, spellSlotsUsed: {},
    hitDiceUsedByClass: { fighter: 0 },
  }
}

function wizardBard(spells = []) {
  return {
    ...structuredClone(base), name: 'Step 13 two-source spell',
    class: 'wizard', subclass: null, level: 6,
    classes: [
      { classSlug: 'wizard', subclassSlug: null, level: 5, levelGains: { 1: {}, 2: {}, 3: {}, 4: {}, 5: {} } },
      { classSlug: 'bard', subclassSlug: null, level: 1, levelGains: { 1: {} } },
    ],
    abilities: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 18 },
    maxHp: 10, currentHp: 10, spells, spellSlotsUsed: {},
    hitDiceUsedByClass: { wizard: 0, bard: 0 },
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
    name: 'step-13.json', mimeType: 'application/json',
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

async function chooseExistingClass(page, className) {
  const chooser = page.getByRole('dialog').filter({ hasText: 'Which class gains a level?' }).last()
  if (await chooser.count()) await chooser.getByRole('button').filter({ hasText: className }).first().click()
}

async function openLevel4(page) {
  await levelRow(page).getByRole('button', { name: '+' }).click()
  await chooseExistingClass(page, 'Fighter')
  return page.getByRole('dialog').filter({ hasText: 'Level 4!' }).last()
}

async function editAbilityUp(page, shortName) {
  const section = page.getByRole('heading', { name: 'Ability Scores' }).locator('..')
  const box = section.getByText(shortName, { exact: true }).locator('xpath=..')
  await box.getByRole('button', { name: '+' }).first().click()
  await page.waitForTimeout(250)
  return box
}

async function levelDownFighter(page) {
  await page.getByRole('tab', { name: 'Character' }).click()
  await levelRow(page).getByRole('button', { name: '−' }).click()
  const review = page.getByRole('dialog').filter({ hasText: /Undo Fighter level 4/ }).last()
  await page.waitForTimeout(200)
  if (await review.count()) {
    throw new Error('complete level-gain history unexpectedly opened the legacy review dialog')
  }
  await page.getByText('Fighter 3', { exact: true }).first().waitFor()
  await page.waitForTimeout(400)
}

async function runLevel4Asi() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Storage is not persistent|Failed to load resource|api\//i.test(message.text())) errors.push(message.text())
  })
  try {
    await importCharacter(page, fighterLevel3('Step 13 ASI rollback'))
    const dialog = await openLevel4(page)
    await dialog.getByRole('button', { name: /^STR(?: \+1)?$/ }).click()
    await dialog.getByRole('button', { name: /^STR(?: \+1)?$/ }).click()
    await dialog.getByRole('button', { name: /^Level Up/ }).last().click()
    await page.getByText('Fighter 4', { exact: true }).first().waitFor()
    const strAfterAsi = page.getByRole('heading', { name: 'Ability Scores' }).locator('..').getByText('STR', { exact: true }).locator('xpath=..')
    check('ASI level 4 saves +2 STR', await strAfterAsi.getByText('12', { exact: true }).count() === 1)
    const manualBox = await editAbilityUp(page, 'STR')
    check('manual STR edit survives beside recorded ASI', await manualBox.getByText('13', { exact: true }).count() === 1)
    await levelDownFighter(page)
    const afterUndo = page.getByRole('heading', { name: 'Ability Scores' }).locator('..').getByText('STR', { exact: true }).locator('xpath=..')
    const identity = await page.locator('#sheet-panel-character').innerText()
    check('ASI rollback removes only recorded +2 and keeps manual +1', /Level\s+−\s+3/.test(identity) && await afterUndo.getByText('11', { exact: true }).count() === 1,
      `identity=${identity.replace(/\s+/g, ' ').slice(0, 180)} str=${await afterUndo.innerText()}`)
    await page.reload()
    await page.getByRole('tab', { name: 'Character' }).click()
    const afterReload = page.getByRole('heading', { name: 'Ability Scores' }).locator('..').getByText('STR', { exact: true }).locator('xpath=..')
    check('ASI rollback persists after reload', /Level\s+−\s+3/.test(await page.locator('#sheet-panel-character').innerText()) && await afterReload.getByText('11', { exact: true }).count() === 1,
      `identity=${(await page.locator('#sheet-panel-character').innerText()).replace(/\s+/g, ' ').slice(0, 180)} str=${await afterReload.innerText()}`)
  } catch (error) {
    check('ASI lifecycle harness', false, String(error).slice(0, 300))
  } finally {
    if (errors.length) check('ASI browser errors', false, errors.join(' | ').slice(0, 300))
    await context.close()
  }
}

async function runLevel4Feat() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Storage is not persistent|Failed to load resource|api\//i.test(message.text())) errors.push(message.text())
  })
  try {
    await importCharacter(page, fighterLevel3('Step 13 feat rollback'))
    const dialog = await openLevel4(page)
    await dialog.getByRole('button', { name: 'Take a Feat', exact: true }).click()
    await dialog.getByRole('button', { name: /Choose feat/ }).click()
    const picker = page.getByRole('dialog').filter({ hasText: 'Choose Feat' }).last()
    await picker.getByRole('button').filter({ hasText: 'Alert' }).first().click()
    const detail = page.getByRole('dialog').filter({ hasText: 'Alert' }).last()
    await detail.getByRole('button', { name: 'Select', exact: true }).click()
    await dialog.getByRole('button', { name: /^Level Up/ }).last().click()
    await page.getByText('Fighter 4', { exact: true }).first().waitFor()
    check('level 4 feat selection saves Alert', (await page.locator('#sheet-panel-character').innerText()).includes('Alert'))
    const dexBox = await editAbilityUp(page, 'DEX')
    check('manual DEX edit saves alongside feat', await dexBox.getByText('11', { exact: true }).count() === 1)
    await levelDownFighter(page)
    const afterUndoText = await page.locator('#sheet-panel-character').innerText()
    const afterUndoDex = page.getByRole('heading', { name: 'Ability Scores' }).locator('..').getByText('DEX', { exact: true }).locator('xpath=..')
    check('feat rollback removes Alert and keeps manual DEX', /Level\s+−\s+3/.test(afterUndoText) && !afterUndoText.includes('Alert') && await afterUndoDex.getByText('11', { exact: true }).count() === 1,
      `identity=${afterUndoText.replace(/\s+/g, ' ').slice(0, 180)} dex=${await afterUndoDex.innerText()}`)
    await page.reload()
    await page.getByRole('tab', { name: 'Character' }).click()
    const reloadText = await page.locator('#sheet-panel-character').innerText()
    const reloadDex = page.getByRole('heading', { name: 'Ability Scores' }).locator('..').getByText('DEX', { exact: true }).locator('xpath=..')
    check('feat rollback persists after reload', /Level\s+−\s+3/.test(reloadText) && !reloadText.includes('Alert') && await reloadDex.getByText('11', { exact: true }).count() === 1,
      `identity=${reloadText.replace(/\s+/g, ' ').slice(0, 180)} dex=${await reloadDex.innerText()}`)
  } catch (error) {
    check('feat lifecycle harness', false, String(error).slice(0, 300))
  } finally {
    if (errors.length) check('feat browser errors', false, errors.join(' | ').slice(0, 300))
    await context.close()
  }
}

async function runTwoSourceSpell() {
  const context = await browser.newContext()
  const page = await context.newPage({ viewport: { width: 1000, height: 1400 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !/Storage is not persistent|Failed to load resource|api\//i.test(message.text())) errors.push(message.text())
  })
  try {
    await importCharacter(page, wizardBard())
    await page.getByRole('tab', { name: 'Spells' }).click()
    const spells = page.locator('#sheet-panel-spells')
    const caster = spells.getByRole('combobox', { name: 'Spellcasting class' })
    check('Spells exposes Wizard and Bard caster sources', await caster.count() === 1 && (await caster.locator('option').allTextContents()).some(t => /Wizard/.test(t)) && (await caster.locator('option').allTextContents()).some(t => /Bard/.test(t)))
    const add = spells.getByRole('button', { name: /Add Spell/ })
    await add.click()
    const picker = page.getByRole('dialog').filter({ hasText: 'Add Spell' }).last()
    await picker.getByRole('button').filter({ hasText: 'Detect Magic' }).first().click()
    await page.getByRole('dialog').filter({ hasText: 'Detect Magic' }).last().getByRole('button', { name: 'Select', exact: true }).click()
    await spells.getByText('Detect Magic', { exact: true }).first().waitFor()
    const wizardRow = spells.getByRole('button', { name: 'Detect Magic', exact: true }).first().locator('xpath=../..')
    await wizardRow.getByTitle('Not prepared').click()
    await wizardRow.getByTitle('Prepared').waitFor()
    const bardValue = await caster.locator('option').filter({ hasText: 'Bard' }).getAttribute('value')
    if (!bardValue) throw new Error('Bard caster option missing')
    await caster.selectOption(bardValue)
    await add.click()
    const bardPicker = page.getByRole('dialog').filter({ hasText: 'Add Spell' }).last()
    await bardPicker.getByRole('button').filter({ hasText: 'Detect Magic' }).first().click()
    await page.getByRole('dialog').filter({ hasText: 'Detect Magic' }).last().getByRole('button', { name: 'Select', exact: true }).click()
    await page.waitForTimeout(350)
    const spellRows = spells.getByRole('button', { name: 'Detect Magic', exact: true })
    const sourceSelects = spells.locator('select[title="Choose the class that granted this spell"]')
    check('Spells retains dual Detect Magic grants', await spellRows.count() === 2 && await sourceSelects.count() === 2)
    const selectedSources = await sourceSelects.evaluateAll(selects => selects.map(s => s.value))
    check('Spells rows preserve distinct Wizard/Bard sources', selectedSources.includes('wizard:') && selectedSources.includes('bard:'))
    await page.reload()
    await page.getByRole('tab', { name: 'Spells' }).click()
    check('dual grants survive reload in Spells', await page.locator('#sheet-panel-spells').getByRole('button', { name: 'Detect Magic', exact: true }).count() === 2)

    await page.getByRole('tab', { name: 'Combat' }).click()
    const combat = page.locator('#sheet-panel-combat')
    const combatRows = combat.getByRole('button', { name: 'Detect Magic', exact: true })
    const combatSources = combat.locator('select[title="Choose the class that granted this spell"]')
    check('Combat renders both source-specific Detect Magic rows', await combatRows.count() === 2 && await combatSources.count() === 2,
      `rows=${await combatRows.count()} sources=${await combatSources.count()}`)
    const combatBardValue = await combatSources.last().locator('option').filter({ hasText: 'Bard' }).getAttribute('value')
    if (!combatBardValue) throw new Error('Bard combat source option missing')
    await combatSources.last().selectOption(combatBardValue)
    await page.waitForTimeout(300)
    check('Combat source choice accepts Bard for a shared spell', (await combatSources.last().inputValue()) === 'bard:')
  } catch (error) {
    check('two-source spell harness', false, String(error).slice(0, 300))
  } finally {
    if (errors.length) check('two-source browser errors', false, errors.join(' | ').slice(0, 300))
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
  await runLevel4Asi()
  await runLevel4Feat()
  await runTwoSourceSpell()
} finally {
  if (browser) await browser.close()
  if (devServer) await devServer.close()
}
console.log('STEP13_SUMMARY', JSON.stringify(results))
process.exitCode = results.some(result => !result.ok) ? 1 : 0
