import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:5173'
const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const base = JSON.parse(readFileSync(join(repo, '.agents/skills/verify/drivers/verify-dummy.json'), 'utf8')).character
const results = []
const check = (label, ok, detail = '') => {
  results.push({ label, ok: Boolean(ok), detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${label}${detail ? ` | ${detail}` : ''}`)
}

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
  await page.locator('input[accept=".json"]').setInputFiles({
    name: 'ui.json', mimeType: 'application/json', buffer: Buffer.from(payload),
  })
  await page.getByRole('dialog').waitFor({ state: 'detached' }).catch(() => {})
  await page.getByText(character.name, { exact: true }).first().click()
  await page.waitForURL('**/character/**')
  await page.getByRole('tab', { name: 'Character' }).click()
  await page.getByText('Identity', { exact: true }).waitFor()
}

function makeCharacter(name, classes) {
  const primary = classes[0]
  return {
    ...structuredClone(base), name,
    class: primary.classSlug, subclass: primary.subclassSlug ?? null,
    level: classes.reduce((total, entry) => total + entry.level, 0), classes,
    hitDiceUsedByClass: Object.fromEntries(classes.map(entry => [entry.classSlug, 0])),
    spells: [], spellSlotsUsed: {},
  }
}

try {
  // Martial primary → wizard: add through the actual level-up picker, save, reload,
  // then remove the secondary through the level-down picker.
  await importCharacter(makeCharacter('UI Fighter Wizard', [
    { classSlug: 'fighter', subclassSlug: null, level: 1, levelGains: { 1: {} } },
  ]))
  const levelRow = () => page.getByText('Level', { exact: true }).last().locator('xpath=..')
  await levelRow().getByRole('button', { name: '+' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Add new class/ }).click()
  await page.getByRole('dialog').getByText('Wizard', { exact: true }).first().click()
  await page.getByRole('dialog').getByRole('button', { name: 'Select', exact: true }).click()
  await page.getByRole('button', { name: /Level Up anyway/ }).click()
  await page.getByText('Wizard 1', { exact: true }).first().waitFor()
  check('sheet add: Fighter 1 → Wizard 1 commits without save warning',
    (await page.locator('body').innerText()).includes('Fighter 1')
      && (await page.locator('body').innerText()).includes('Wizard 1')
      && !(await page.locator('body').innerText()).includes('Change could not be saved'))
  await page.reload()
  await page.getByText('Wizard 1', { exact: true }).first().waitFor()
  check('sheet add: second class survives reload', (await page.locator('body').innerText()).includes('Fighter 1'))
  await levelRow().getByRole('button', { name: '−' }).click()
  await page.getByRole('dialog').getByRole('button').filter({ hasText: 'Wizard' }).click()
  await page.getByText('Fighter', { exact: true }).first().waitFor()
  check('sheet remove: secondary Wizard can be removed',
    !(await page.locator('body').innerText()).includes('Wizard 1')
      && !(await page.locator('body').innerText()).includes('Change could not be saved'))
  await page.reload()
  await page.getByRole('tab', { name: 'Character' }).click()
  await page.getByText('Identity', { exact: true }).waitFor()
  const remainingText = await page.locator('#sheet-panel-character').innerText()
  check('sheet remove: Fighter remains after reload',
    remainingText.includes('Fighter') && !remainingText.includes('Wizard 1'))

  // Different casting abilities: Wizard + Cleric, then picker source selection.
  await importCharacter(makeCharacter('UI Wizard Cleric', [
    { classSlug: 'wizard', subclassSlug: null, level: 1, levelGains: { 1: {} } },
    { classSlug: 'cleric', subclassSlug: null, level: 1, levelGains: { 1: {} } },
  ]))
  await page.getByRole('tab', { name: 'Spells' }).click()
  const spellsText = await page.locator('#sheet-panel-spells').innerText()
  check('sheet caster pair: Wizard/Cleric renders both class sources',
    spellsText.includes('Wizard') && spellsText.includes('Cleric'))
  await page.reload()
  await page.getByRole('tab', { name: 'Spells' }).click()
  check('sheet caster pair: source picker survives reload',
    (await page.locator('#sheet-panel-spells').innerText()).includes('Wizard'))

  // Existing-class level-up: explicit HP entry persists, and the class hit die
  // remains the source shown by the Combat sheet.
  await importCharacter(makeCharacter('UI Fighter HP', [
    { classSlug: 'fighter', subclassSlug: null, level: 1, levelGains: { 1: {} } },
  ]))
  await levelRow().getByRole('button', { name: '+' }).click()
  await page.getByRole('dialog').getByRole('button').filter({ hasText: 'Fighter' }).click()
  const hitPoints = page.getByText('Hit Points', { exact: true }).locator('xpath=..')
  await hitPoints.getByRole('button', { name: '+' }).click()
  await page.getByRole('button', { name: 'Level Up!', exact: true }).click()
  await page.getByText('Fighter 2', { exact: true }).first().waitFor()
  await page.getByRole('tab', { name: 'Combat' }).click()
  const maxHpText = await page.locator('#sheet-panel-combat').getByText('Max HP', { exact: true }).first().locator('xpath=..').innerText()
  const combatText = await page.locator('#sheet-panel-combat').innerText()
  check('level-up: Fighter HP +1 and d10 hit die render in Combat',
    /17/.test(maxHpText) && combatText.includes('d10'), `${maxHpText.replace(/\s+/g, ' ')}`)
  await page.reload()
  await page.getByRole('tab', { name: 'Combat' }).click()
  const maxHpReload = await page.locator('#sheet-panel-combat').getByText('Max HP', { exact: true }).first().locator('xpath=..').innerText()
  check('level-up: HP and class level survive reload', /17/.test(maxHpReload)
    && (await page.locator('#sheet-panel-combat').innerText()).includes('d10'))
} catch (error) {
  check('UI matrix harness', false, String(error).slice(0, 300))
} finally {
  await browser.close()
  console.log('UI_SUMMARY', JSON.stringify(results))
  process.exitCode = results.some(result => !result.ok) ? 1 : 0
}
