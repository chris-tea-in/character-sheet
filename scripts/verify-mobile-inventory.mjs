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
const seed = JSON.parse(await readFile(
  new URL('../.agents/skills/verify/drivers/verify-bard.json', import.meta.url), 'utf8',
))
const name = 'Regression Inventory'
seed.character.name = name
seed.character.equipment = [{ id: 'bag', name: 'Bag of Holding', quantity: 1 }]
const equipment = {
  weapons: [
    { name: 'Club', weapon_type: 'Simple Melee', damage_dice: '1d4', properties: [] },
    { name: 'Test Weapon', magical: true, weapon_type: 'Varies', rarity: 'Rare', properties: [] },
  ],
  armor: [{ name: 'Leather', armor_type: 'Light', ac_formula: '11 + Dex' }],
  adventuring_gear: [{ name: 'Torch' }, { name: 'Rope' }],
}

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH })
try {
  const page = await browser.newPage({ ...devices['iPhone 13'], serviceWorkers: 'block' })
  page.on('pageerror', console.error)
  page.setDefaultTimeout(5000)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) {
      await route.fulfill({ status: 404 })
      return
    }
    const pathname = extname(url.pathname) ? url.pathname : '/index.html'
    if (pathname === '/data/equipment.json') return route.fulfill({ json: equipment })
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
  const bag = page.getByRole('dialog', { name: /Bag of Holding/ })
  async function openBag() {
    await page.getByText('Inventory', { exact: true }).first().tap()
    await page.getByTitle("View this container's inventory").tap()
    await bag.waitFor()
  }
  await openBag()
  const choices = [['Item', 'Torch'], ['Weapon', 'Club'], ['Armor', 'Leather']]
  for (const [kind, item] of choices) {
    const add = bag.getByRole('button', { name: 'Add ' + kind, exact: true })
    await add.tap()
    const picker = page.getByRole('dialog', { name: 'Add ' + kind })
    await picker.getByText(item, { exact: true }).tap()
    await page.getByRole('dialog', { name: item, exact: true })
      .getByRole('button', { name: 'Select', exact: true }).tap()
    await bag.getByText(item, { exact: true }).waitFor()
    await add.tap()
    await picker.getByText('Back to bag').tap()
    await bag.waitFor()
  }
  // Variable-base items open two more dialogs before returning to the bag.
  await bag.getByRole('button', { name: 'Add Weapon' }).tap()
  const weapons = page.getByRole('dialog', { name: 'Add Weapon' })
  await weapons.getByText('Rare', { exact: true }).tap()
  await weapons.getByText('Test Weapon', { exact: true }).tap()
  await page.getByRole('button', { name: 'Select', exact: true }).tap()
  await page.getByRole('button', { name: 'Choose base' }).tap()
  await page.getByRole('dialog', { name: 'Choose Base Weapon' }).getByText('Club', { exact: true }).tap()
  await page.getByRole('button', { name: 'Select', exact: true }).tap()
  await bag.getByText('Test Weapon', { exact: true }).waitFor()
  await bag.getByRole('button', { name: 'Close', exact: true }).tap()

  // A sheet add after closing the bag must go to carried equipment.
  await page.getByRole('button', { name: 'Add Item', exact: true }).tap()
  await page.getByRole('dialog', { name: 'Add Item' }).getByText('Rope', { exact: true }).tap()
  await page.getByRole('button', { name: 'Select', exact: true }).tap()
  await page.getByText('Rope', { exact: true }).first().waitFor()
  await page.reload()
  await openBag()
  for (const [, item] of choices) await bag.getByText(item, { exact: true }).waitFor()
  await bag.getByText('Test Weapon', { exact: true }).waitFor()
  console.log('PASS: mobile inventory stays open, preserves bag contents and allows sheet adds')
} finally {
  await browser.close()
}
