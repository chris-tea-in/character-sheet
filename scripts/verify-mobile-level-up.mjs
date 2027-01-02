// Run after npm run build. Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome.
import { chromium, devices } from 'playwright'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const origin = 'http://localhost'
const contentTypes = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
}
// Pass --bard to test a delayed subclass choice followed by learning a spell.
const bard = process.argv.includes('--bard')
const fixture = bard ? 'bard' : 'champion'
const className = bard ? 'Bard' : 'Fighter'
const subclass = bard ? null : 'battle-master'
const picks = bard ? [/^Raulothim['’]s Psychic Lance$/] : ['Precision Attack', 'Riposte']
const seed = JSON.parse(await readFile(
  new URL(`../.agents/skills/verify/drivers/verify-${fixture}.json`, import.meta.url), 'utf8',
))
const name = `Regression ${className}`
Object.assign(seed.character, {
  name,
  level: 6,
  subclass,
  classes: [{ classSlug: seed.character.class, subclassSlug: subclass, level: 6 }],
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
    name: 'character.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(seed)),
  })
  await page.getByText(name, { exact: true }).first().tap()
  const levelRow = page.getByText('Level', { exact: true }).locator('..')
  await levelRow.getByRole('button', { name: '+', exact: true }).tap()
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(className) }).tap()
  const levelUp = page.getByRole('dialog', { name: 'Level 7!', exact: true })
  if (bard) {
    await levelUp.getByRole('button', { name: 'Choose Subclass' }).tap()
    await page.getByRole('dialog', { name: 'Choose Bard Subclass' })
      .getByText(/College of Lore/i).first().tap()
    await page.getByRole('dialog', { name: /College of Lore/i })
      .getByRole('button', { name: 'Select', exact: true }).tap()
    await levelUp.getByRole('button', { name: /Change .*College of Lore/i }).waitFor()
  }
  await levelUp.getByRole('button', { name: bard ? /Choose spell/i : /Choose maneuvers/i }).tap()
  const picker = page.getByRole('dialog', { name: bard ? 'Choose Spell' : 'Choose Maneuvers', exact: true })
  for (const pick of picks) {
    await picker.getByText(pick, { exact: true }).tap()
    await page.getByRole('dialog', { name: pick, exact: true })
      .getByRole('button', { name: 'Select', exact: true }).tap()
  }

  for (const pick of picks) {
    await levelUp.getByText(bard ? /Psychic Lance ✕$/ : `${pick} ✕`, { exact: true }).waitFor()
  }
  await levelUp.getByRole('button', { name: 'Level Up!', exact: true }).tap()
  await levelUp.waitFor({ state: 'hidden' })
  await page.reload()
  await page.getByText(`${className} 7`, { exact: true }).waitFor()
  if (bard) {
    await page.getByText(/College of Lore/i).first().waitFor()
    await page.getByText('Spells', { exact: true }).first().tap()
  }
  for (const pick of picks) {
    await page.getByText(pick, { exact: true }).first().waitFor()
  }
  console.log(`PASS: mobile level-up saves ${className} 7 with all selections`)
} finally {
  await browser.close()
}
