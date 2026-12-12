// Run after npm run build. Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome.
import { chromium, devices } from 'playwright'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

const origin = 'http://localhost'
const contentTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}
const seed = JSON.parse(await readFile(
  new URL('../.agents/skills/verify/drivers/verify-champion.json', import.meta.url), 'utf8',
))
const name = 'Regression Battle Master'
const maneuvers = ['Precision Attack', 'Riposte']
Object.assign(seed.character, {
  name,
  level: 6,
  subclass: 'battle-master',
  classes: [{ classSlug: 'fighter', subclassSlug: 'battle-master', level: 6 }],
})

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL })
try {
  const page = await browser.newPage({ ...devices['iPhone 13'], serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      await route.fulfill({ status: 404 })
      return
    }
    const pathname = extname(url.pathname) ? url.pathname : '/index.html'
    await route.fulfill({
      contentType: contentTypes[extname(pathname)] ?? 'application/octet-stream',
      body: await readFile(new URL(`../dist${pathname}`, import.meta.url)),
    })
  })
  await page.goto(origin)
  await page.getByRole('button', { name: 'Got it', exact: true }).tap()
  await page.getByRole('button', { name: 'Data', exact: true }).tap()
  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: 'fighter.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(seed)),
  })
  await page.getByText(name, { exact: true }).first().tap()
  const levelRow = page.getByText('Level', { exact: true }).locator('..')
  await levelRow.getByRole('button', { name: '+', exact: true }).tap()
  await page.getByRole('dialog').getByRole('button', { name: /Fighter/ }).tap()
  const levelUp = page.getByRole('dialog', { name: 'Level 7!', exact: true })
  await levelUp.getByRole('button', { name: /Choose maneuvers/i }).tap()
  const picker = page.getByRole('dialog', { name: 'Choose Maneuvers', exact: true })
  for (const maneuver of maneuvers) {
    await picker.getByText(maneuver, { exact: true }).tap()
    await page.getByRole('dialog', { name: maneuver, exact: true })
      .getByRole('button', { name: 'Select', exact: true }).tap()
  }

  for (const maneuver of maneuvers) {
    await levelUp.getByText(`${maneuver} ✕`, { exact: true }).waitFor()
  }
  await levelUp.getByRole('button', { name: 'Level Up!', exact: true }).tap()
  await levelUp.waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText('Fighter 7', { exact: true }).waitFor()
  for (const maneuver of maneuvers) {
    assert.equal(await page.getByText(maneuver, { exact: true }).first().isVisible(), true)
  }
  console.log('PASS: mobile taps keep both maneuvers in the dialog and save Fighter 7 with both picks')
} finally {
  await browser.close()
}
