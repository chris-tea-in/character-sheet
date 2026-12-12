import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it } from 'vitest'

const script = resolve(import.meta.dirname, '../../scripts/build-data.js')
const catalogs = [
  'backgrounds', 'class-abilities', 'class-feature-effects', 'class-features',
  'classes', 'equipment', 'feats', 'feature-categories', 'feature-descriptions',
  'races', 'rules', 'spells', 'subclasses',
]
let root: string

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'sheet-public-build-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function publicBuild() {
  execFileSync(process.execPath, [script], {
    cwd: root, env: { ...process.env, PUBLIC_BUILD_MODE: '1' }, stdio: 'pipe',
  })
}

it('creates empty catalogs and replaces data from a previous full build', () => {
  const output = join(root, 'public/data')
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'rules.json'), '{"private":true}')
  publicBuild()
  expect(readdirSync(output).sort()).toEqual(catalogs.map(name => name + '.json'))
  for (const name of catalogs) {
    const contents = JSON.parse(readFileSync(join(output, name + '.json'), 'utf8'))
    expect(contents).toEqual(name === 'class-abilities' ? [] : {})
  }
})

it('stops a public build if an unknown file would be included', () => {
  const output = join(root, 'public/data')
  mkdirSync(output, { recursive: true })
  writeFileSync(join(output, 'custom.json'), 'private')
  expect(publicBuild).toThrow(/unexpected file/i)
  expect(readFileSync(join(output, 'custom.json'), 'utf8')).toBe('private')
})
