import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import fs from 'node:fs'
import { Miniflare } from 'miniflare'
import { defaultCharacter, normalizeNewCharacter } from '../src/types/character'
import { reconcileDecision } from '../src/store/reconcile'
import type { Env } from './_lib/auth'
import { onRequestPut as putChar, onRequestDelete as delChar } from './api/characters/[id]'
import { onRequestGet as listChars } from './api/characters'
import { onRequestGet as campaignChars } from './api/campaigns/[id]/characters'
import { onRequestPut as putMe } from './api/me'
import { onRequestGet as listNotes, onRequestPost as postNote } from './api/campaigns/[id]/notes'
import { onRequestPut as putNote, onRequestDelete as delNote } from './api/campaigns/[id]/notes/[noteId]'
import { onRequestPost as postLocation } from './api/campaigns/[id]/locations'
import { onRequestPost as postNpc } from './api/campaigns/[id]/npcs'
import { onRequestGet as listItems, onRequestPost as postItem, onRequestPatch as editItem, onRequestDelete as deleteItem } from './api/campaigns/[id]/items'
import { onRequestGet as listCompanions, onRequestPost as postCompanion } from './api/campaigns/[id]/companions'
import { onRequestPut as putCompanion, onRequestDelete as delCompanion } from './api/campaigns/[id]/companions/[companionId]'
import { defaultCompanion } from '../shared/companionValidation'
import { resolveLegacyLanguage } from '../src/components/sheet/DescriptionBlock'

// Backend authority tests. The handlers run against a REAL local D1 (Miniflare,
// in-process, zero Cloudflare/free-tier usage), so the WHERE-scoping, json_set,
// ON CONFLICT, and tombstone SQL are all genuinely exercised — not mocked.
//
// Identity: in production it comes from the verified Access JWT. Here we drive the
// DEV_EMAIL bypass (env.DEV_EMAIL set + an `x-dev-email` header per request) so we
// can act as different users WITHOUT minting signed tokens — the JWT-crypto path
// is auth.ts's concern; THIS suite is about what each verified identity is allowed
// to do, which is the security-critical part.

let mf: Miniflare
let env: Env

/** Split schema.sql into runnable statements (drop comment lines, split on `;`). */
function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter(l => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean)
}

beforeAll(async () => {
  mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response(null) } };',
    d1Databases: { DB: ':memory:' },
    compatibilityDate: '2026-06-16',
  })
  const DB = await mf.getD1Database('DB')
  env = {
    DB,
    DEV_EMAIL: 'seed@example.com',          // enables the x-dev-email override path
    TEAM_DOMAIN: 'https://test.cloudflareaccess.com',
    POLICY_AUD: 'test-aud',
  } as unknown as Env

  const sql = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8')
  for (const stmt of statements(sql)) {
    // ALTER ADD COLUMN has no IF NOT EXISTS; ignore a duplicate on re-apply.
    try { await DB.prepare(stmt).run() } catch (e) {
      if (!/duplicate column/i.test(String(e))) throw e
    }
  }
})

afterAll(async () => { await mf.dispose() })

beforeEach(async () => {
  // Every table any suite writes to — a missing entry here leaks rows across
  // tests and silently rots count/visibility assertions.
  for (const t of ['characters', 'campaigns', 'campaign_members', 'users',
    'campaign_items', 'campaign_notes', 'campaign_locations', 'campaign_npcs',
    'campaign_companions']) {
    await env.DB.prepare(`DELETE FROM ${t}`).run()
  }
})

describe('Shared item descriptions', () => {
  const dm = 'dm@example.com'
  const player = 'player@example.com'
  const data = { category: 'wondrous_item', name: 'Moonstone', rarity: 'Rare', attunement: true, charges: { max: 3 } }
  let item: { id: string; updatedAt: number }

  beforeEach(async () => {
    await seedCampaign('a', dm, [player])
    const res = await postItem(ctx(request('POST', { email: dm, body: { category: data.category, data } }), { id: 'a' }))
    item = await res.json()
  })

  function edit(description: unknown, email = dm, id = 'a') {
    const body = { itemId: item.id, updatedAt: item.updatedAt, description, name: 'Ignored' }
    return editItem(ctx(request('PATCH', { email, body }), { id }))
  }

  async function read() {
    const res = await listItems(ctx(request('GET', { email: player }), { id: 'a' }))
    return (await res.json() as { items: unknown[] }).items
  }

  it('shares multiline text, rejects stale writes and allows clearing without replacing other fields', async () => {
    const description = 'Glows at night.\nFades at dawn.'
    const saved = await edit(description)
    expect(saved.status).toBe(200)
    expect((await edit('stale')).status).toBe(409)
    const { updatedAt } = await saved.json() as { updatedAt: number }
    expect(updatedAt).toBeGreaterThan(item.updatedAt)
    item.updatedAt = updatedAt
    expect(await read()).toEqual([expect.objectContaining({ ...item, data: { ...data, description } })])
    expect((await edit('')).status).toBe(200)
    expect(await read()).toEqual([expect.objectContaining({ data: { ...data, description: '' } })])
  })

  it('protects campaign boundaries, invalid edits and deleted rows', async () => {
    await seedCampaign('b', dm, [])
    expect((await edit('changed', player)).status).toBe(403)
    expect((await edit('changed', dm, 'b')).status).toBe(404)
    expect((await edit(42)).status).toBe(400)
    expect((await edit('x'.repeat(8000))).status).toBe(400)
    expect(await read()).toEqual([expect.objectContaining({ ...item, data })])
    await deleteItem(ctx(request('DELETE', { email: dm, url: `http://localhost/api?itemId=${item.id}` }), { id: 'a' }))
    expect((await edit('changed')).status).toBe(404)
    expect(await read()).toEqual([])
  })
})

function request(method: string, opts: { body?: unknown; email?: string; url?: string } = {}): Request {
  const headers: Record<string, string> = {}
  if (opts.email) headers['x-dev-email'] = opts.email
  if (opts.body !== undefined) headers['content-type'] = 'application/json'
  // `url` matters for handlers that read query params (notes subject filters).
  return new Request(opts.url ?? 'http://localhost:8788/api', {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ctx(req: Request, params: Record<string, string> = {}): any {
  return { request: req, env, params }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function seedCampaign(id: string, dm: string, players: string[]) {
  await env.DB.prepare(
    'INSERT INTO campaigns (id,name,dm_email,invite_code,created_at,updated_at,deleted) VALUES (?,?,?,?,1,1,0)',
  ).bind(id, 'Camp', dm, 'CODE-' + id).run()
  await env.DB.prepare(
    'INSERT INTO campaign_members (campaign_id,email,role,joined_at) VALUES (?,?,?,1)',
  ).bind(id, dm, 'dm').run()
  for (const p of players) {
    await env.DB.prepare(
      'INSERT INTO campaign_members (campaign_id,email,role,joined_at) VALUES (?,?,?,1)',
    ).bind(id, p, 'player').run()
  }
}

const newBody = (name: string, updatedAt = 1, extra: Record<string, unknown> = {}) =>
  ({ updatedAt, patch: { ...defaultCharacter(name), ...extra } })

/** Hold each concurrent handler after its first D1 character read. The route
 * still uses Miniflare's real D1 statements; the wrapper only makes the stale
 * snapshot race deterministic. */
function characterReadBarrier(parties: number): D1Database {
  let reads = 0
  let release!: () => void
  const ready = new Promise<void>(resolve => { release = resolve })

  const wrapStatement = (statement: any, gate: boolean): any => new Proxy(statement, {
    get(target, property, receiver) {
      if (property === 'bind') return (...values: unknown[]) => wrapStatement(target.bind(...values), gate)
      if (property === 'first' && gate) {
        return async (...values: unknown[]) => {
          const row = await target.first(...values)
          if (reads++ < parties) {
            if (reads === parties) release()
            await ready
          }
          return row
        }
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })

  return new Proxy(env.DB, {
    get(target, property, receiver) {
      if (property !== 'prepare') {
        const value = Reflect.get(target, property, receiver)
        return typeof value === 'function' ? value.bind(target) : value
      }
      return (sql: string) => wrapStatement(
        target.prepare(sql),
        /^SELECT owner_email, data, updated_at, campaign_id, deleted FROM characters WHERE id = \?$/.test(sql),
      )
    },
  })
}

/** Intercept only character mutations while retaining Miniflare D1 for all
 * reads and unforced writes. It lets retries exercise a changed authority
 * boundary deterministically. */
function characterWriteInterceptor(opts: { beforeFirstWrite?: () => Promise<void>; alwaysMiss?: boolean } = {}) {
  let writes = 0
  let first = true
  const wrapStatement = (statement: any, mutatesCharacter: boolean): any => new Proxy(statement, {
    get(target, property, receiver) {
      if (property === 'bind') return (...values: unknown[]) => wrapStatement(target.bind(...values), mutatesCharacter)
      if (property === 'run' && mutatesCharacter) {
        return async (...values: unknown[]) => {
          writes++
          if (first) {
            first = false
            await opts.beforeFirstWrite?.()
          }
          if (opts.alwaysMiss) return { meta: { changes: 0 } }
          return target.run(...values)
        }
      }
      const value = Reflect.get(target, property, receiver)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })

  return {
    DB: new Proxy(env.DB, {
      get(target, property, receiver) {
        if (property !== 'prepare') {
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        }
        return (sql: string) => wrapStatement(target.prepare(sql), /^UPDATE characters\b/.test(sql))
      },
    }) as D1Database,
    writes: () => writes,
  }
}

describe('PUT /api/characters/:id — ownership & creation', () => {
  it('creates a character and scopes list reads to the owner', async () => {
    const res = await putChar(ctx(request('PUT', { body: newBody('Aragorn'), email: 'owner@a.com' }), { id: 'c1' }))
    expect(res.status).toBe(200)

    const ownerList = await listChars(ctx(request('GET', { email: 'owner@a.com' })))
    expect(((await ownerList.json()) as any).characters.map((c: any) => c.id)).toContain('c1')

    const otherList = await listChars(ctx(request('GET', { email: 'intruder@a.com' })))
    expect(((await otherList.json()) as any).characters).toHaveLength(0)
  })

  it('rejects a PUT from a non-owner who is not the DM, leaving data unchanged', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Mine'), email: 'owner@a.com' }), { id: 'c2' }))
    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { name: 'Hacked' } }, email: 'intruder@a.com' }), { id: 'c2' }))
    expect(res.status).toBe(403)
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('c2').first<any>()
    expect(JSON.parse(row.data).name).toBe('Mine')
  })

  it('rejects a patch that would make the merged character invalid', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Valid'), email: 'owner@a.com' }), { id: 'c4' }))
    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { level: 0 } }, email: 'owner@a.com' }), { id: 'c4' }))
    expect(res.status).toBe(400)
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('c4').first<any>()
    expect(JSON.parse(row.data).level).toBe(1) // original kept
  })

  it('rejects null, non-finite, and unsafe timestamp payloads without throwing', async () => {
    const nullBody = await putChar(ctx(request('PUT', { body: null, email: 'owner@a.com' }), { id: 'bad-null' }))
    expect(nullBody.status).toBe(400)

    const overflow = new Request('http://localhost:8788/api', {
      method: 'PUT', headers: { 'content-type': 'application/json', 'x-dev-email': 'owner@a.com' },
      body: `{"updatedAt":1e400,"patch":${JSON.stringify(defaultCharacter('Overflow'))}}`,
    })
    const nonFinite = await putChar(ctx(overflow, { id: 'bad-infinity' }))
    expect(nonFinite.status).toBe(400)

    const unsafeCreated = await putChar(ctx(request('PUT', {
      body: { createdAt: Number.MAX_SAFE_INTEGER + 1, updatedAt: 1, patch: defaultCharacter('Unsafe') }, email: 'owner@a.com',
    }), { id: 'bad-created' }))
    expect(unsafeCreated.status).toBe(400)
  })

  it('clamps a far-future client updatedAt to server time (anti clock-skew pinning)', async () => {
    const future = Date.now() + 1000 * 60 * 60 * 24 * 365 // +1 year
    const res = await putChar(ctx(request('PUT', { body: { updatedAt: future, patch: defaultCharacter('Timebomb') }, email: 'owner@a.com' }), { id: 'tb' }))
    expect(res.status).toBe(200)
    const echoed = ((await res.json()) as any).updatedAt
    expect(echoed).toBeLessThan(future) // not allowed to pin a far-future version
    const row = await env.DB.prepare('SELECT updated_at FROM characters WHERE id=?').bind('tb').first<any>()
    expect(row.updated_at).toBeLessThan(future)
    expect(row.updated_at).toBe(echoed)
  })

  it('passes a sane client updatedAt through unchanged', async () => {
    const sane = Date.now()
    const res = await putChar(ctx(request('PUT', { body: { updatedAt: sane, patch: defaultCharacter('Normal') }, email: 'owner@a.com' }), { id: 'norm' }))
    expect(((await res.json()) as any).updatedAt).toBe(sane)
  })

  it('field-scoped merge: a patch of one field preserves the others', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Hero', 1, { alignment: 'lawful-good' }), email: 'owner@a.com' }), { id: 'c3' }))
    await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { name: 'Renamed' } }, email: 'owner@a.com' }), { id: 'c3' }))
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('c3').first<any>()
    const data = JSON.parse(row.data)
    expect(data.name).toBe('Renamed')          // changed field
    expect(data.alignment).toBe('lawful-good')  // untouched field survives
  })

  it('round trips legacy language resolution without retaining the stale mixed cloud field', async () => {
    // The cloud still has the pre-migration mixed list, while this device has
    // already classified Dwarvish as explicitly learned and left two entries
    // unresolved. Resolving Common as racial must replace both cloud fields.
    await putChar(ctx(request('PUT', {
      body: newBody('Legacy Hero', 1, {
        languages: ['Common', 'Dwarvish', 'Draconic'],
      }),
      email: 'owner@a.com',
    }), { id: 'legacy-languages' }))

    const local = {
      languages: ['Dwarvish'],
      legacyLanguages: ['Common', 'Draconic'],
    }
    const patch = resolveLegacyLanguage(local, 'Common', false)
    expect(patch).toEqual({
      languages: ['Dwarvish'],
      legacyLanguages: ['Draconic'],
    })

    const response = await putChar(ctx(request('PUT', {
      body: { updatedAt: 2, patch },
      email: 'owner@a.com',
    }), { id: 'legacy-languages' }))
    expect(response.status).toBe(200)

    const pulled = await listChars(ctx(request('GET', { email: 'owner@a.com' })))
    const remote = ((await pulled.json()) as any).characters[0].data
    const freshDevice = normalizeNewCharacter(remote)
    expect(freshDevice.languages).toEqual(['Dwarvish'])
    expect(freshDevice.legacyLanguages).toEqual(['Draconic'])
  })

  it('retries a stale snapshot so concurrent disjoint patches both survive', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Hero', 1, { notes: 'Original' }), email: 'owner@a.com' }), { id: 'race' }))
    const racingEnv = { ...env, DB: characterReadBarrier(2) }
    const first = putChar({ request: request('PUT', { body: { updatedAt: 2, patch: { name: 'Renamed' } }, email: 'owner@a.com' }), env: racingEnv, params: { id: 'race' } } as any)
    const second = putChar({ request: request('PUT', { body: { updatedAt: 2, patch: { notes: 'Changed concurrently' } }, email: 'owner@a.com' }), env: racingEnv, params: { id: 'race' } } as any)

    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult.status).toBe(200)
    expect(secondResult.status).toBe(200)

    const row = await env.DB.prepare('SELECT data, updated_at FROM characters WHERE id=?').bind('race').first<any>()
    expect(JSON.parse(row.data)).toMatchObject({ name: 'Renamed', notes: 'Changed concurrently' })
    expect(row.updated_at).toBeGreaterThan(2)
  })

  it('never overwrites a different owner when concurrent creates collide', async () => {
    const racingEnv = { ...env, DB: characterReadBarrier(2) }
    const first = putChar({ request: request('PUT', { body: newBody('First'), email: 'first@a.com' }), env: racingEnv, params: { id: 'same-id' } } as any)
    const second = putChar({ request: request('PUT', { body: newBody('Second'), email: 'second@a.com' }), env: racingEnv, params: { id: 'same-id' } } as any)

    const results = await Promise.all([first, second])
    expect(results.map(r => r.status).sort()).toEqual([200, 403])

    const row = await env.DB.prepare('SELECT owner_email, data FROM characters WHERE id=?').bind('same-id').first<any>()
    expect(JSON.parse(row.data).name).toBe(row.owner_email === 'first@a.com' ? 'First' : 'Second')
  })

  it('preserves an explicit null patch for a nullable character field', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Hero', 1, { subclass: 'champion' }), email: 'owner@a.com' }), { id: 'null-patch' }))
    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { subclass: null } }, email: 'owner@a.com' }), { id: 'null-patch' }))
    expect(res.status).toBe(200)
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('null-patch').first<any>()
    expect(JSON.parse(row.data).subclass).toBeNull()
  })

  it('advances the revision when a slower client updates a newer row', async () => {
    const base = Date.now() + 120_000
    await env.DB.prepare(
      'INSERT INTO characters (id,owner_email,data,created_at,updated_at,deleted,campaign_id) VALUES (?,?,?,?,?,?,?)',
    ).bind('slow-clock', 'owner@a.com', JSON.stringify(defaultCharacter('Hero')), 1, base, 0, null).run()

    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 1, patch: { name: 'Slow but accepted' } }, email: 'owner@a.com' }), { id: 'slow-clock' }))
    const body = await res.json() as any
    expect(res.status).toBe(200)
    expect(body.updatedAt).toBeGreaterThan(base)
    const row = await env.DB.prepare('SELECT updated_at FROM characters WHERE id=?').bind('slow-clock').first<any>()
    expect(row.updated_at).toBe(body.updatedAt)
    // The client records the echoed revision as both its local timestamp and
    // reconciliation base, so a later pull is already settled.
    expect(reconcileDecision({
      localExists: true, localUpdatedAt: body.updatedAt, base: body.updatedAt,
      remoteUpdatedAt: body.updatedAt, remoteDeleted: false,
    })).toBe('none')
  })

  it('returns conflict after bounded compare-and-swap exhaustion', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Hero'), email: 'owner@a.com' }), { id: 'exhausted' }))
    const intercepted = characterWriteInterceptor({ alwaysMiss: true })
    const res = await putChar({ request: request('PUT', { body: { updatedAt: 2, patch: { name: 'Never lands' } }, email: 'owner@a.com' }), env: { ...env, DB: intercepted.DB }, params: { id: 'exhausted' } } as any)
    expect(res.status).toBe(409)
    expect(intercepted.writes()).toBe(4)
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('exhausted').first<any>()
    expect(JSON.parse(row.data).name).toBe('Hero')
  })
})

describe('PUT /api/characters/:id — DM authority', () => {
  it('lets the DM edit a member’s stats but strips ownership/campaign changes', async () => {
    await seedCampaign('camp1', 'dm@a.com', ['player@a.com'])
    await putChar(ctx(request('PUT', { body: newBody('PC', 1, { campaignId: 'camp1' }), email: 'player@a.com' }), { id: 'pc1' }))

    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { name: 'DM Renamed', campaignId: null } }, email: 'dm@a.com' }), { id: 'pc1' }))
    expect(res.status).toBe(200)

    const row = await env.DB.prepare('SELECT data, campaign_id FROM characters WHERE id=?').bind('pc1').first<any>()
    expect(JSON.parse(row.data).name).toBe('DM Renamed') // stat edit applied
    expect(row.campaign_id).toBe('camp1')                // campaignId strip → membership untouched
  })

  it('rejects an owner moving a character into a campaign they are not a member of', async () => {
    await seedCampaign('camp9', 'dm@a.com', [])
    const res = await putChar(ctx(request('PUT', { body: newBody('Sneaky', 1, { campaignId: 'camp9' }), email: 'outsider@a.com' }), { id: 'sneak' }))
    expect(res.status).toBe(403)
  })

  it('allows an owner who left a campaign to keep editing unrelated character fields', async () => {
    await seedCampaign('former-member', 'dm@a.com', ['owner@a.com'])
    await putChar(ctx(request('PUT', { body: newBody('PC', 1, { campaignId: 'former-member' }), email: 'owner@a.com' }), { id: 'former-member-pc' }))
    await env.DB.prepare('DELETE FROM campaign_members WHERE campaign_id = ? AND email = ?').bind('former-member', 'owner@a.com').run()

    const res = await putChar(ctx(request('PUT', { body: { updatedAt: 2, patch: { name: 'Still mine' } }, email: 'owner@a.com' }), { id: 'former-member-pc' }))
    expect(res.status).toBe(200)
    const row = await env.DB.prepare('SELECT data, campaign_id FROM characters WHERE id=?').bind('former-member-pc').first<any>()
    expect(JSON.parse(row.data).name).toBe('Still mine')
    expect(row.campaign_id).toBe('former-member')
  })

  it('rechecks DM authority when it changes between authorization and mutation', async () => {
    await seedCampaign('lost-dm', 'dm@a.com', ['player@a.com'])
    await putChar(ctx(request('PUT', { body: newBody('PC', 1, { campaignId: 'lost-dm' }), email: 'player@a.com' }), { id: 'lost-dm-pc' }))
    const intercepted = characterWriteInterceptor({
      beforeFirstWrite: () => env.DB.prepare('UPDATE campaigns SET deleted = 1 WHERE id = ?').bind('lost-dm').run().then(() => undefined),
    })

    const res = await putChar({ request: request('PUT', { body: { updatedAt: 2, patch: { name: 'DM write' } }, email: 'dm@a.com' }), env: { ...env, DB: intercepted.DB }, params: { id: 'lost-dm-pc' } } as any)
    expect(res.status).toBe(403)
    const row = await env.DB.prepare('SELECT data FROM characters WHERE id=?').bind('lost-dm-pc').first<any>()
    expect(JSON.parse(row.data).name).toBe('PC')
  })

  it('rechecks owner membership when it changes between validation and mutation', async () => {
    await seedCampaign('lost-member', 'dm@a.com', ['owner@a.com'])
    await putChar(ctx(request('PUT', { body: newBody('PC'), email: 'owner@a.com' }), { id: 'lost-member-pc' }))
    const intercepted = characterWriteInterceptor({
      beforeFirstWrite: () => env.DB.prepare('DELETE FROM campaign_members WHERE campaign_id = ? AND email = ?').bind('lost-member', 'owner@a.com').run().then(() => undefined),
    })

    const res = await putChar({ request: request('PUT', { body: { updatedAt: 2, patch: { campaignId: 'lost-member' } }, email: 'owner@a.com' }), env: { ...env, DB: intercepted.DB }, params: { id: 'lost-member-pc' } } as any)
    expect(res.status).toBe(403)
    const row = await env.DB.prepare('SELECT data, campaign_id FROM characters WHERE id=?').bind('lost-member-pc').first<any>()
    expect(JSON.parse(row.data).campaignId).toBeNull()
    expect(row.campaign_id).toBeNull()
  })
})

describe('DELETE /api/characters/:id — owner-only tombstone', () => {
  it('tombstones on owner delete and rejects a non-owner delete', async () => {
    await putChar(ctx(request('PUT', { body: newBody('Doomed'), email: 'owner@a.com' }), { id: 'c5' }))

    const bad = await delChar(ctx(request('DELETE', { email: 'intruder@a.com' }), { id: 'c5' }))
    expect(bad.status).toBe(403)

    const ok = await delChar(ctx(request('DELETE', { email: 'owner@a.com' }), { id: 'c5' }))
    expect(ok.status).toBe(200)

    const deletedAt = ((await ok.json()) as any).updatedAt
    const row = await env.DB.prepare('SELECT deleted, updated_at FROM characters WHERE id=?').bind('c5').first<any>()
    expect(row.deleted).toBe(1) // soft delete, not a hard removal
    expect(deletedAt).toBeGreaterThan(1)
    expect(row.updated_at).toBe(deletedAt)
  })

  it('advances a tombstone revision beyond a newer stored revision', async () => {
    const base = Date.now() + 120_000
    await env.DB.prepare(
      'INSERT INTO characters (id,owner_email,data,created_at,updated_at,deleted,campaign_id) VALUES (?,?,?,?,?,?,?)',
    ).bind('slow-delete', 'owner@a.com', JSON.stringify(defaultCharacter('Hero')), 1, base, 0, null).run()

    const res = await delChar(ctx(request('DELETE', { email: 'owner@a.com' }), { id: 'slow-delete' }))
    const body = await res.json() as any
    expect(res.status).toBe(200)
    expect(body.updatedAt).toBeGreaterThan(base)
    const row = await env.DB.prepare('SELECT deleted, updated_at FROM characters WHERE id=?').bind('slow-delete').first<any>()
    expect(row).toMatchObject({ deleted: 1, updated_at: body.updatedAt })
  })
})

describe('GET /api/campaigns/:id/characters — visibility', () => {
  it('DM sees all members’ sheets, a player sees only their own, a non-member is forbidden', async () => {
    await seedCampaign('camp2', 'dm@a.com', ['p1@a.com', 'p2@a.com'])
    await putChar(ctx(request('PUT', { body: newBody('P1C', 1, { campaignId: 'camp2' }), email: 'p1@a.com' }), { id: 'p1c' }))
    await putChar(ctx(request('PUT', { body: newBody('P2C', 1, { campaignId: 'camp2' }), email: 'p2@a.com' }), { id: 'p2c' }))

    const dmRes = await campaignChars(ctx(request('GET', { email: 'dm@a.com' }), { id: 'camp2' }))
    expect(((await dmRes.json()) as any).characters).toHaveLength(2)

    const p1Res = await campaignChars(ctx(request('GET', { email: 'p1@a.com' }), { id: 'camp2' }))
    const p1Chars = ((await p1Res.json()) as any).characters
    expect(p1Chars).toHaveLength(1)
    expect(p1Chars[0].id).toBe('p1c')

    const outRes = await campaignChars(ctx(request('GET', { email: 'outsider@a.com' }), { id: 'camp2' }))
    expect(outRes.status).toBe(403)
  })
})

// ── Campaign notes / locations / NPCs (Phase F) ─────────────────────────────────

const notesUrl = (subjectKind = 'campaign', subjectId?: string) => {
  const p = new URLSearchParams({ subjectKind })
  if (subjectId) p.set('subjectId', subjectId)
  return `http://localhost:8788/api/notes?${p}`
}

async function addNote(camp: string, email: string, body: Record<string, unknown>) {
  return postNote(ctx(request('POST', { body, email }), { id: camp }))
}

describe('campaign notes — hidden-note privacy is enforced in SQL', () => {
  it('a player cannot read another player’s hidden note; the DM can, with authorship', async () => {
    await seedCampaign('cn1', 'dm@a.com', ['p1@a.com', 'p2@a.com'])
    await addNote('cn1', 'p1@a.com', { subjectKind: 'campaign', visibility: 'public', body: 'The tavern is safe.' })
    await addNote('cn1', 'p1@a.com', { subjectKind: 'campaign', visibility: 'hidden', body: 'I stole the idol.' })

    const asP2 = await listNotes(ctx(request('GET', { email: 'p2@a.com', url: notesUrl() }), { id: 'cn1' }))
    const p2Notes = ((await asP2.json()) as any).notes
    expect(p2Notes).toHaveLength(1)
    expect(p2Notes[0].body).toBe('The tavern is safe.')

    const asP1 = await listNotes(ctx(request('GET', { email: 'p1@a.com', url: notesUrl() }), { id: 'cn1' }))
    expect(((await asP1.json()) as any).notes).toHaveLength(2)

    const asDm = await listNotes(ctx(request('GET', { email: 'dm@a.com', url: notesUrl() }), { id: 'cn1' }))
    const dmNotes = ((await asDm.json()) as any).notes
    expect(dmNotes).toHaveLength(2)
    const hidden = dmNotes.find((n: any) => n.visibility === 'hidden')
    expect(hidden.authorEmail).toBe('p1@a.com')
  })

  it('non-members are forbidden from reading or writing notes', async () => {
    await seedCampaign('cn2', 'dm@a.com', ['p1@a.com'])
    const read = await listNotes(ctx(request('GET', { email: 'outsider@a.com', url: notesUrl() }), { id: 'cn2' }))
    expect(read.status).toBe(403)
    const write = await addNote('cn2', 'outsider@a.com', { subjectKind: 'campaign', visibility: 'public', body: 'hi' })
    expect(write.status).toBe(403)
  })

  it('hidden notes on location and character subjects stay hidden from other players', async () => {
    await seedCampaign('cn3', 'dm@a.com', ['p1@a.com', 'p2@a.com'])

    // Location subject
    const locRes = await postLocation(ctx(request('POST', { body: { name: 'Waterdeep' }, email: 'p1@a.com' }), { id: 'cn3' }))
    const locId = ((await locRes.json()) as any).id
    await addNote('cn3', 'p1@a.com', { subjectKind: 'location', subjectId: locId, visibility: 'hidden', body: 'Secret door in the sewer.' })
    const locAsP2 = await listNotes(ctx(request('GET', { email: 'p2@a.com', url: notesUrl('location', locId) }), { id: 'cn3' }))
    expect(((await locAsP2.json()) as any).notes).toHaveLength(0)
    const locAsDm = await listNotes(ctx(request('GET', { email: 'dm@a.com', url: notesUrl('location', locId) }), { id: 'cn3' }))
    expect(((await locAsDm.json()) as any).notes).toHaveLength(1)

    // Character subject (character must belong to this campaign)
    await putChar(ctx(request('PUT', { body: newBody('PC', 1, { campaignId: 'cn3' }), email: 'p1@a.com' }), { id: 'cnpc1' }))
    await addNote('cn3', 'p1@a.com', { subjectKind: 'character', subjectId: 'cnpc1', visibility: 'hidden', body: 'He is secretly a lich.' })
    const chAsP2 = await listNotes(ctx(request('GET', { email: 'p2@a.com', url: notesUrl('character', 'cnpc1') }), { id: 'cn3' }))
    expect(((await chAsP2.json()) as any).notes).toHaveLength(0)
    const chAsDm = await listNotes(ctx(request('GET', { email: 'dm@a.com', url: notesUrl('character', 'cnpc1') }), { id: 'cn3' }))
    expect(((await chAsDm.json()) as any).notes).toHaveLength(1)
  })

  it('rejects notes on unknown/foreign subjects', async () => {
    await seedCampaign('cn4', 'dm@a.com', ['p1@a.com'])
    const res = await addNote('cn4', 'p1@a.com', { subjectKind: 'location', subjectId: 'nope', visibility: 'public', body: 'orphan' })
    expect(res.status).toBe(400)
  })
})

describe('campaign notes — author-or-DM edit rights', () => {
  it('author and DM can edit/delete; another player cannot', async () => {
    await seedCampaign('cn5', 'dm@a.com', ['p1@a.com', 'p2@a.com'])
    const created = await addNote('cn5', 'p1@a.com', { subjectKind: 'campaign', visibility: 'public', body: 'v1' })
    const noteId = ((await created.json()) as any).id

    const p2Edit = await putNote(ctx(request('PUT', { body: { body: 'vandalized' }, email: 'p2@a.com' }), { id: 'cn5', noteId }))
    expect(p2Edit.status).toBe(403)

    const p1Edit = await putNote(ctx(request('PUT', { body: { body: 'v2' }, email: 'p1@a.com' }), { id: 'cn5', noteId }))
    expect(p1Edit.status).toBe(200)

    const dmEdit = await putNote(ctx(request('PUT', { body: { visibility: 'hidden' }, email: 'dm@a.com' }), { id: 'cn5', noteId }))
    expect(dmEdit.status).toBe(200)

    const row = await env.DB.prepare('SELECT body, visibility FROM campaign_notes WHERE id=?').bind(noteId).first<any>()
    expect(row.body).toBe('v2')
    expect(row.visibility).toBe('hidden')

    const p2Del = await delNote(ctx(request('DELETE', { email: 'p2@a.com' }), { id: 'cn5', noteId }))
    expect(p2Del.status).toBe(403)
    const dmDel = await delNote(ctx(request('DELETE', { email: 'dm@a.com' }), { id: 'cn5', noteId }))
    expect(dmDel.status).toBe(200)
    const tomb = await env.DB.prepare('SELECT deleted FROM campaign_notes WHERE id=?').bind(noteId).first<any>()
    expect(tomb.deleted).toBe(1)
  })
})

describe('campaign notes — a kicked author loses their edit rights', () => {
  it('author removed from the campaign can no longer edit, delete, or read', async () => {
    await seedCampaign('cn8', 'dm@a.com', ['p1@a.com'])
    const created = await addNote('cn8', 'p1@a.com', { subjectKind: 'campaign', visibility: 'public', body: 'I was here.' })
    const noteId = ((await created.json()) as any).id

    // DM kicks p1 — authorship alone must not survive membership.
    await env.DB.prepare('DELETE FROM campaign_members WHERE campaign_id = ? AND email = ?')
      .bind('cn8', 'p1@a.com').run()

    const edit = await putNote(ctx(request('PUT', { body: { body: 'vandalized after kick' }, email: 'p1@a.com' }), { id: 'cn8', noteId }))
    expect(edit.status).toBe(403)
    const del = await delNote(ctx(request('DELETE', { email: 'p1@a.com' }), { id: 'cn8', noteId }))
    expect(del.status).toBe(403)
    const read = await listNotes(ctx(request('GET', { email: 'p1@a.com', url: notesUrl() }), { id: 'cn8' }))
    expect(read.status).toBe(403)

    const row = await env.DB.prepare('SELECT body, deleted FROM campaign_notes WHERE id=?').bind(noteId).first<any>()
    expect(row.body).toBe('I was here.')  // untouched
    expect(row.deleted).toBe(0)

    // The DM (still a member) retains full authority over the orphaned note.
    const dmDel = await delNote(ctx(request('DELETE', { email: 'dm@a.com' }), { id: 'cn8', noteId }))
    expect(dmDel.status).toBe(200)
  })
})

describe('campaign notes / locations / NPCs — input caps', () => {
  it('rejects an oversized note body and an empty one', async () => {
    await seedCampaign('cn6', 'dm@a.com', ['p1@a.com'])
    const big = await addNote('cn6', 'p1@a.com', { subjectKind: 'campaign', visibility: 'public', body: 'x'.repeat(33_000) })
    expect(big.status).toBe(400)
    const empty = await addNote('cn6', 'p1@a.com', { subjectKind: 'campaign', visibility: 'public', body: '   ' })
    expect(empty.status).toBe(400)
  })

  it('rejects invalid location/NPC names and NPCs pinned to unknown locations', async () => {
    await seedCampaign('cn7', 'dm@a.com', ['p1@a.com'])
    const noName = await postLocation(ctx(request('POST', { body: { name: '  ' }, email: 'p1@a.com' }), { id: 'cn7' }))
    expect(noName.status).toBe(400)
    const longName = await postLocation(ctx(request('POST', { body: { name: 'x'.repeat(200) }, email: 'p1@a.com' }), { id: 'cn7' }))
    expect(longName.status).toBe(400)
    const badPin = await postNpc(ctx(request('POST', { body: { name: 'Bob', locationId: 'nowhere' }, email: 'p1@a.com' }), { id: 'cn7' }))
    expect(badPin.status).toBe(400)
  })
})

describe('PUT /api/me — username uniqueness', () => {
  it('is unique case-insensitively, but a user may re-save their own name', async () => {
    const a = await putMe(ctx(request('PUT', { body: { username: 'Gandalf' }, email: 'a@a.com' })))
    expect(a.status).toBe(200)

    const b = await putMe(ctx(request('PUT', { body: { username: 'gandalf' }, email: 'b@a.com' })))
    expect(b.status).toBe(409)

    const again = await putMe(ctx(request('PUT', { body: { username: 'GANDALF' }, email: 'a@a.com' })))
    expect(again.status).toBe(200)
  })

  it('rejects an invalid username', async () => {
    const res = await putMe(ctx(request('PUT', { body: { username: '   ' }, email: 'a@a.com' })))
    expect(res.status).toBe(400)
  })
})

describe('campaign companions — creation, visibility, co-edit, reassignment', () => {
  const DM = 'dm@a.com'
  const P1 = 'p1@a.com'
  const P2 = 'p2@a.com'

  // Seed the campaign + one campaign character per player (owner writes mirror
  // data.campaignId into the indexed campaign_id column the visibility JOIN uses).
  async function seedParty() {
    await seedCampaign('camp', DM, [P1, P2])
    await putChar(ctx(request('PUT', { body: newBody('Thorin', 1, { campaignId: 'camp' }), email: P1 }), { id: 'p1c' }))
    await putChar(ctx(request('PUT', { body: newBody('Mira', 1, { campaignId: 'camp' }), email: P2 }), { id: 'p2c' }))
  }

  const wolf = (name = 'Wolf') => ({
    ...defaultCompanion(name),
    kindLine: 'Medium beast, unaligned',
    ac: 13,
    maxHp: 11,
    currentHp: 11,
    attacks: [{ name: 'Bite', toHit: 4, damageDice: '2d4', damageBonus: 2, damageType: 'piercing', notes: 'reach 5 ft.' }],
  })

  async function create(email: string, assignedCharacterId: string | null, data: unknown = wolf(), campaign = 'camp') {
    return postCompanion(ctx(
      request('POST', { body: { assignedCharacterId, data }, email }), { id: campaign },
    ))
  }

  async function listIds(email: string, campaign = 'camp'): Promise<string[]> {
    const res = await listCompanions(ctx(request('GET', { email }), { id: campaign }))
    expect(res.status).toBe(200)
    return ((await res.json()) as any).companions.map((c: any) => c.id)
  }

  it('player creates for their own character; visibility scopes to owner + DM', async () => {
    await seedParty()
    const res = await create(P1, 'p1c')
    expect(res.status).toBe(200)
    const id = ((await res.json()) as any).id

    expect(await listIds(P1)).toContain(id)
    expect(await listIds(P2)).not.toContain(id)
    expect(await listIds(DM)).toContain(id)
  })

  it('player create: another player’s character 403, unknown character 400, pool 403', async () => {
    await seedParty()
    expect((await create(P1, 'p2c')).status).toBe(403)
    expect((await create(P1, 'ghost')).status).toBe(400)
    expect((await create(P1, null)).status).toBe(403)
  })

  it('non-member gets no access at all', async () => {
    await seedParty()
    const res = await listCompanions(ctx(request('GET', { email: 'stranger@a.com' }), { id: 'camp' }))
    expect(res.status).toBe(403)
    expect((await create('stranger@a.com', 'p1c')).status).toBe(403)
  })

  it('DM pool rows: invisible to players, visible to the DM; author keeps sight of own creations', async () => {
    await seedParty()
    const dmPool = await create(DM, null)
    expect(dmPool.status).toBe(200)
    const dmPoolId = ((await dmPool.json()) as any).id

    // p1 authors one; the DM moves it to the pool — the author must still see it.
    const authored = await create(P1, 'p1c', wolf('Owl'))
    const authoredId = ((await authored.json()) as any).id
    const move = await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: null }, email: DM }),
      { id: 'camp', companionId: authoredId },
    ))
    expect(move.status).toBe(200)

    expect(await listIds(DM)).toEqual(expect.arrayContaining([dmPoolId, authoredId]))
    expect(await listIds(P1)).toContain(authoredId)      // author's pooled creation
    expect(await listIds(P1)).not.toContain(dmPoolId)    // DM's pool row stays hidden
    expect(await listIds(P2)).not.toContain(dmPoolId)
    expect(await listIds(P2)).not.toContain(authoredId)
  })

  it('co-edit: assignee-owner and author can PUT data, other members cannot', async () => {
    await seedParty()
    const res = await create(DM, 'p1c')  // DM-authored, assigned to p1's character
    const id = ((await res.json()) as any).id

    const edited = { ...wolf(), currentHp: 5 }
    const p1Edit = await putCompanion(ctx(
      request('PUT', { body: { data: edited }, email: P1 }), { id: 'camp', companionId: id },
    ))
    expect(p1Edit.status).toBe(200)
    const row = await env.DB.prepare('SELECT data FROM campaign_companions WHERE id=?').bind(id).first<any>()
    expect(JSON.parse(row.data).currentHp).toBe(5)

    const p2Edit = await putCompanion(ctx(
      request('PUT', { body: { data: wolf() }, email: P2 }), { id: 'camp', companionId: id },
    ))
    expect(p2Edit.status).toBe(403)
  })

  it('kicked author loses PUT and DELETE (membership-first)', async () => {
    await seedParty()
    const res = await create(P1, 'p1c')
    const id = ((await res.json()) as any).id

    await env.DB.prepare('DELETE FROM campaign_members WHERE campaign_id=? AND email=?').bind('camp', P1).run()

    const put = await putCompanion(ctx(
      request('PUT', { body: { data: wolf() }, email: P1 }), { id: 'camp', companionId: id },
    ))
    expect(put.status).toBe(403)
    const del = await delCompanion(ctx(request('DELETE', { email: P1 }), { id: 'camp', companionId: id }))
    expect(del.status).toBe(403)
  })

  it('delete: assignee-owner (non-author) 403, author 200, DM 200', async () => {
    await seedParty()
    const a = ((await (await create(DM, 'p1c')).json()) as any).id
    const b = ((await (await create(P1, 'p1c', wolf('Owl'))).json()) as any).id

    expect((await delCompanion(ctx(request('DELETE', { email: P1 }), { id: 'camp', companionId: a }))).status).toBe(403)
    expect((await delCompanion(ctx(request('DELETE', { email: P1 }), { id: 'camp', companionId: b }))).status).toBe(200)
    expect((await delCompanion(ctx(request('DELETE', { email: DM }), { id: 'camp', companionId: a }))).status).toBe(200)
    expect(await listIds(DM)).toHaveLength(0)
  })

  it('reassignment: DM anywhere incl. pool; player only own-to-own; yank-back blocked', async () => {
    await seedParty()
    // p1 owns a second campaign character for the own-to-own move.
    await putChar(ctx(request('PUT', { body: newBody('Balin', 1, { campaignId: 'camp' }), email: P1 }), { id: 'p1c2' }))
    const id = ((await (await create(P1, 'p1c')).json()) as any).id

    const ownToOwn = await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: 'p1c2' }, email: P1 }), { id: 'camp', companionId: id },
    ))
    expect(ownToOwn.status).toBe(200)

    expect((await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: 'p2c' }, email: P1 }), { id: 'camp', companionId: id },
    ))).status).toBe(403)
    expect((await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: null }, email: P1 }), { id: 'camp', companionId: id },
    ))).status).toBe(403)

    const dmMove = await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: 'p2c' }, email: DM }), { id: 'camp', companionId: id },
    ))
    expect(dmMove.status).toBe(200)

    // Yank-back: the author no longer owns the current assignment, so 403.
    expect((await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: 'p1c' }, email: P1 }), { id: 'camp', companionId: id },
    ))).status).toBe(403)

    expect((await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: null }, email: DM }), { id: 'camp', companionId: id },
    ))).status).toBe(200)
    expect((await putCompanion(ctx(
      request('PUT', { body: { assignedCharacterId: 'bogus' }, email: DM }), { id: 'camp', companionId: id },
    ))).status).toBe(400)
  })

  it('a companion id is dead outside its campaign (404, no cross-campaign reach)', async () => {
    await seedParty()
    await seedCampaign('other', DM, [])
    const id = ((await (await create(P1, 'p1c')).json()) as any).id

    const put = await putCompanion(ctx(
      request('PUT', { body: { data: wolf() }, email: DM }), { id: 'other', companionId: id },
    ))
    expect(put.status).toBe(404)
    const del = await delCompanion(ctx(request('DELETE', { email: DM }), { id: 'other', companionId: id }))
    expect(del.status).toBe(404)
  })

  it('rejects malformed stat blocks and enforces the campaign cap', async () => {
    await seedParty()
    const badDice = wolf()
    badDice.attacks[0].damageDice = '2d6+'
    expect((await create(P1, 'p1c', badDice)).status).toBe(400)

    const tooMany = { ...wolf(), attacks: Array.from({ length: 21 }, (_, i) => ({ ...wolf().attacks[0], name: `A${i}` })) }
    expect((await create(P1, 'p1c', tooMany)).status).toBe(400)

    const oversize = {
      ...wolf(),
      playerNotes: 'x'.repeat(1900),
      senses: 'y'.repeat(1900),
      traits: Array.from({ length: 20 }, (_, i) => ({ name: `T${i}`, description: 'z'.repeat(700) })),
    }
    expect((await create(P1, 'p1c', oversize)).status).toBe(400)

    for (let i = 0; i < 100; i++) {
      await env.DB.prepare(
        `INSERT INTO campaign_companions (id,campaign_id,assigned_character_id,data,created_by,created_at,updated_at,deleted)
         VALUES (?,?,?,?,?,1,1,0)`,
      ).bind(`bulk${i}`, 'camp', 'p1c', JSON.stringify(wolf()), DM).run()
    }
    expect((await create(DM, 'p1c')).status).toBe(400)
  })
})
