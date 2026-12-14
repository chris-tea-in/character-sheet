import type { NewCharacter } from '../types/character'
import type { WeaponItem, ArmorItem, WondrousItem } from '../types/data'
import type { CompanionData } from '../../shared/companionValidation'
import { validateCampaignItem } from '../../shared/itemValidation'

// Thin same-origin fetch wrapper around the cloud-storage API. Identity is
// solved by Cloudflare Access (the Access cookie rides along on same-origin
// requests; the Function reads the verified email from the injected JWT), so
// these calls send no credentials of their own.

export interface Me {
  email: string
  username: string | null  // null until the user picks one (onboarding)
}

/** A synced row for the caller's own characters (includes tombstones). */
export interface SyncedCharacter {
  id: string
  createdAt: number
  updatedAt: number
  deleted: boolean
  data: NewCharacter
}

/** A character within a campaign, tagged with its owner (DM sees all; a player sees only their own). */
export interface CampaignCharacter {
  id: string
  ownerEmail: string
  ownerUsername: string | null  // owner's display name, null until they onboard
  createdAt: number
  updatedAt: number
  data: NewCharacter
}

export interface Campaign {
  id: string
  name: string
  role: 'dm' | 'player'
  dmEmail: string
  inviteCode?: string  // only present for the DM
}

export interface CampaignMember {
  email: string
  role: 'dm' | 'player'
  username: string | null  // display name, null until they onboard
}

/** A thin, list-only view of another player's character (no full sheet). The class
 *  label is computed server-side and already honors that player's disguise. */
export interface RosterCharacter {
  id: string
  name: string
  classLabel: string
}

/** One other player in the campaign and their characters (party roster). */
export interface RosterMember {
  email: string
  username: string | null  // display name, null until they onboard
  characters: RosterCharacter[]
}

// Every response is classified into exactly one of: good read, auth expired, or
// bad/offline. Callers never merge anything but a good read, so a truncated,
// non-JSON, or error response can never be misread as data (and absence can
// never be misread as a delete — deletes travel only as explicit tombstones).
export type SyncFailureReason = 'auth-expired' | 'forbidden' | 'offline'

export type SyncResult<T> =
  | { ok: true; data: T }
  | { ok: false; reason: SyncFailureReason }

const TIMEOUT_MS = 10_000
let authExpiredHandler: (() => void) | null = null

export function setAuthExpiredHandler(handler: (() => void) | null): void {
  authExpiredHandler = handler
}

function classifyFailure(response: Response): SyncFailureReason | null {
  if (response.type === 'opaqueredirect' || response.status === 401) {
    authExpiredHandler?.()
    return 'auth-expired'
  }
  if (response.status === 403) return 'forbidden'
  return response.ok ? null : 'offline'
}

function accessAwareHeaders(headers?: HeadersInit): Headers {
  const result = new Headers(headers)
  // Cloudflare Access uses this conventional marker to return a 401 to an SPA
  // request whose session expired, rather than navigating that request to login.
  result.set('x-requested-with', 'XMLHttpRequest')
  return result
}

async function request<T>(input: string, init?: RequestInit): Promise<SyncResult<T>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  let res: Response
  try {
    // redirect:'manual' so an expired Access session (which answers with a
    // cross-origin 302 to the login page) surfaces as an opaqueredirect we can
    // detect, rather than a fetch that silently fails CORS.
    res = await fetch(input, {
      ...init,
      headers: accessAwareHeaders(init?.headers),
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    return { ok: false, reason: 'offline' }
  }
  clearTimeout(timer)

  const reason = classifyFailure(res)
  if (reason) return { ok: false, reason }

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) return { ok: false, reason: 'offline' }

  try {
    return { ok: true, data: (await res.json()) as T }
  } catch {
    return { ok: false, reason: 'offline' }
  }
}

export function getMe(): Promise<SyncResult<Me>> {
  return request<Me>('/api/me')
}

// setUsername needs to tell apart 400 (invalid) and 409 (taken) so the dialog can
// show the reason inline — the generic request() collapses both into 'offline'.
// So it has its own fetch, mirroring request()'s redirect/timeout handling.
export type SetUsernameResult =
  | { ok: true; data: Me }
  | { ok: false; reason: 'taken' | 'invalid' | SyncFailureReason; message?: string }

async function readErrorMessage(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: unknown }
    return typeof body?.error === 'string' ? body.error : undefined
  } catch {
    return undefined
  }
}

export async function setUsername(username: string): Promise<SetUsernameResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  let res: Response
  try {
    res = await fetch('/api/me', {
      method: 'PUT',
      headers: accessAwareHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ username }),
      redirect: 'manual',
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    return { ok: false, reason: 'offline' }
  }
  clearTimeout(timer)

  const reason = classifyFailure(res)
  if (reason) return { ok: false, reason }
  if (res.status === 409) return { ok: false, reason: 'taken', message: await readErrorMessage(res) }
  if (res.status === 400) return { ok: false, reason: 'invalid', message: await readErrorMessage(res) }
  if (!res.ok) return { ok: false, reason: 'offline' }

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) return { ok: false, reason: 'offline' }
  try {
    return { ok: true, data: (await res.json()) as Me }
  } catch {
    return { ok: false, reason: 'offline' }
  }
}

export async function pullCharacters(): Promise<SyncResult<SyncedCharacter[]>> {
  const res = await request<{ characters: SyncedCharacter[] }>('/api/characters')
  return res.ok ? { ok: true, data: res.data.characters } : res
}

// Field-scoped push: `patch` carries only the changed top-level fields (the whole
// character for a new row). The server shallow-merges it into the stored JSON, so
// concurrent edits to different fields both survive (see functions/api/characters/[id].ts).
export function pushCharacter(
  payload: { id: string; createdAt: number; updatedAt: number; patch: Partial<NewCharacter> },
  keepalive = false,
): Promise<SyncResult<{ updatedAt?: number }>> {
  // The server echoes the authoritative updated_at it stored (max(stored, ours))
  // so the client can set its reconcile base to exactly that.
  return request<{ updatedAt?: number }>(`/api/characters/${encodeURIComponent(payload.id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
      patch: payload.patch,
    }),
    // keepalive lets the push survive a page-unload flush. The browser caps
    // keepalive bodies at 64 KB; an oversized push simply rejects → it stays
    // queued and retries on the next online/visible event.
    keepalive,
  })
}

export function deleteRemoteCharacter(id: string, keepalive = false): Promise<SyncResult<unknown>> {
  return request(`/api/characters/${encodeURIComponent(id)}`, { method: 'DELETE', keepalive })
}

// ── Campaigns ─────────────────────────────────────────────────────────────────

export async function listCampaigns(): Promise<SyncResult<Campaign[]>> {
  const res = await request<{ campaigns: Campaign[] }>('/api/campaigns')
  return res.ok ? { ok: true, data: res.data.campaigns } : res
}

export function createCampaign(name: string): Promise<SyncResult<Campaign>> {
  return request<Campaign>('/api/campaigns', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function joinCampaign(code: string): Promise<SyncResult<{ id: string; name: string }>> {
  return request<{ id: string; name: string }>('/api/campaigns/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  })
}

export function deleteCampaign(id: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function campaignCharacters(id: string): Promise<SyncResult<CampaignCharacter[]>> {
  const res = await request<{ characters: CampaignCharacter[] }>(`/api/campaigns/${encodeURIComponent(id)}/characters`)
  return res.ok ? { ok: true, data: res.data.characters } : res
}

export async function campaignMembers(id: string): Promise<SyncResult<CampaignMember[]>> {
  const res = await request<{ members: CampaignMember[] }>(`/api/campaigns/${encodeURIComponent(id)}/members`)
  return res.ok ? { ok: true, data: res.data.members } : res
}

// The party roster any member may see: other players + their characters as a
// thin name/class projection (no full sheets). Class labels already honor each
// player's disguise (the DM sees real classes).
export async function campaignRoster(id: string): Promise<SyncResult<RosterMember[]>> {
  const res = await request<{ roster: RosterMember[] }>(`/api/campaigns/${encodeURIComponent(id)}/roster`)
  return res.ok ? { ok: true, data: res.data.roster } : res
}

export function rotateCode(id: string): Promise<SyncResult<{ inviteCode: string }>> {
  return request<{ inviteCode: string }>(`/api/campaigns/${encodeURIComponent(id)}/code`, { method: 'POST' })
}

export function removeMember(id: string, email: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/members/${encodeURIComponent(email)}`, { method: 'DELETE' })
}

// DM-only: remove one player's character from the campaign (clears its membership;
// the character itself is kept by its owner). Players remove their own characters
// locally instead, by setting campaignId to null via the character store.
export function removeCampaignCharacter(campaignId: string, charId: string): Promise<SyncResult<unknown>> {
  return request(
    `/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(charId)}`,
    { method: 'DELETE' },
  )
}

// ── DM-created shared homebrew items (#12, campaign-scoped) ─────────────────────

export interface CampaignItem {
  id: string
  category: 'weapon' | 'armor' | 'shield' | 'wondrous_item'
  data: WeaponItem | ArmorItem | WondrousItem
  createdBy: string
  updatedAt: number
}

/** Any member: the campaign's shared item catalog (merged into the member's own catalog client-side). */
export async function campaignItems(id: string): Promise<SyncResult<CampaignItem[]>> {
  const res = await request<{ items: CampaignItem[] }>(`/api/campaigns/${encodeURIComponent(id)}/items`)
  if (!res.ok) return res
  const items = Array.isArray(res.data.items) ? res.data.items.filter(item =>
    !!item && typeof item === 'object' && validateCampaignItem(item.category, item.data).ok,
  ) : []
  return { ok: true, data: items }
}

/** DM only: add a catalog-shaped item to the campaign. */
export function createCampaignItem(
  id: string,
  category: CampaignItem['category'],
  data: CampaignItem['data'],
): Promise<SyncResult<CampaignItem>> {
  return request<CampaignItem>(`/api/campaigns/${encodeURIComponent(id)}/items`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ category, data }),
  })
}

export function editCampaignItemDescription(
  id: string, item: CampaignItem, description: string,
): Promise<SyncResult<{ description: string; updatedAt: number }>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/items`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ itemId: item.id, updatedAt: item.updatedAt, description }),
  })
}

/** DM only: soft-delete a campaign item. */
export function deleteCampaignItem(id: string, itemId: string): Promise<SyncResult<unknown>> {
  return request(
    `/api/campaigns/${encodeURIComponent(id)}/items?itemId=${encodeURIComponent(itemId)}`,
    { method: 'DELETE' },
  )
}

// ── Campaign notes / locations / NPCs (Phase F) ─────────────────────────────────
// Fetch on open + manual refresh only — no polling (the /api/* PWA rule is
// NetworkOnly, and the free-tier budget assumes read-on-demand).
// IMPORTANT for callers: write paths must surface {ok:false} visibly (inline
// "couldn't save" + KEEP the typed text) — never fire-and-forget a note body.

export type NoteSubjectKind = 'campaign' | 'character' | 'location' | 'npc'

export interface CampaignNote {
  id: string
  subjectKind: NoteSubjectKind
  subjectId: string | null
  authorEmail: string
  authorUsername: string | null
  visibility: 'public' | 'hidden'
  body: string
  createdAt: number
  updatedAt: number
}

export interface CampaignLocation {
  id: string
  name: string
  description: string
  authorEmail: string
  authorUsername: string | null
  createdAt: number
  updatedAt: number
}

export interface CampaignNpc {
  id: string
  locationId: string | null
  name: string
  description: string
  authorEmail: string
  authorUsername: string | null
  createdAt: number
  updatedAt: number
}

/** Any member: the notes THIS viewer may see for a subject (visibility is
 * enforced server-side in SQL — hidden bodies never arrive for other players). */
export async function campaignNotes(
  id: string,
  subjectKind: NoteSubjectKind,
  subjectId?: string,
): Promise<SyncResult<CampaignNote[]>> {
  const params = new URLSearchParams({ subjectKind })
  if (subjectId) params.set('subjectId', subjectId)
  const res = await request<{ notes: CampaignNote[] }>(
    `/api/campaigns/${encodeURIComponent(id)}/notes?${params}`,
  )
  return res.ok ? { ok: true, data: res.data.notes } : res
}

export function createCampaignNote(
  id: string,
  note: { subjectKind: NoteSubjectKind; subjectId?: string; visibility: 'public' | 'hidden'; body: string },
): Promise<SyncResult<CampaignNote>> {
  return request<CampaignNote>(`/api/campaigns/${encodeURIComponent(id)}/notes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(note),
  })
}

/** Author-or-DM: edit a note's body and/or visibility. */
export function updateCampaignNote(
  id: string,
  noteId: string,
  patch: { body?: string; visibility?: 'public' | 'hidden' },
): Promise<SyncResult<{ ok: true; updatedAt: number }>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/notes/${encodeURIComponent(noteId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/** Author-or-DM: soft-delete a note. */
export function deleteCampaignNote(id: string, noteId: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/notes/${encodeURIComponent(noteId)}`, {
    method: 'DELETE',
  })
}

export async function campaignLocations(id: string): Promise<SyncResult<CampaignLocation[]>> {
  const res = await request<{ locations: CampaignLocation[] }>(
    `/api/campaigns/${encodeURIComponent(id)}/locations`,
  )
  return res.ok ? { ok: true, data: res.data.locations } : res
}

export function createCampaignLocation(
  id: string,
  loc: { name: string; description?: string },
): Promise<SyncResult<CampaignLocation>> {
  return request<CampaignLocation>(`/api/campaigns/${encodeURIComponent(id)}/locations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(loc),
  })
}

/** Author-or-DM: edit a location. */
export function updateCampaignLocation(
  id: string,
  locId: string,
  patch: { name?: string; description?: string },
): Promise<SyncResult<{ ok: true; updatedAt: number }>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/locations/${encodeURIComponent(locId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/** Author-or-DM: soft-delete a location. */
export function deleteCampaignLocation(id: string, locId: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/locations/${encodeURIComponent(locId)}`, {
    method: 'DELETE',
  })
}

export async function campaignNpcs(id: string, locationId?: string): Promise<SyncResult<CampaignNpc[]>> {
  const suffix = locationId ? `?locationId=${encodeURIComponent(locationId)}` : ''
  const res = await request<{ npcs: CampaignNpc[] }>(
    `/api/campaigns/${encodeURIComponent(id)}/npcs${suffix}`,
  )
  return res.ok ? { ok: true, data: res.data.npcs } : res
}

export function createCampaignNpc(
  id: string,
  npc: { name: string; description?: string; locationId?: string },
): Promise<SyncResult<CampaignNpc>> {
  return request<CampaignNpc>(`/api/campaigns/${encodeURIComponent(id)}/npcs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(npc),
  })
}

/** Author-or-DM: edit an NPC (locationId: null unpins it). */
export function updateCampaignNpc(
  id: string,
  npcId: string,
  patch: { name?: string; description?: string; locationId?: string | null },
): Promise<SyncResult<{ ok: true; updatedAt: number }>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/npcs/${encodeURIComponent(npcId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/** Author-or-DM: soft-delete an NPC. */
export function deleteCampaignNpc(id: string, npcId: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/npcs/${encodeURIComponent(npcId)}`, {
    method: 'DELETE',
  })
}

// ── Campaign companions (full custom stat blocks) ───────────────────────────────
// Fetch on open + manual refresh, no polling (same read-on-demand contract as
// notes). Server-side visibility: DM sees all; a player sees rows assigned to
// their own characters plus everything they authored (pooled creations included).

export interface CampaignCompanion {
  id: string
  assignedCharacterId: string | null
  data: CompanionData
  createdBy: string
  createdByUsername: string | null
  createdAt: number
  updatedAt: number
}

/** Any member: the companions THIS viewer may see (filtering happens in SQL). */
export async function campaignCompanions(id: string): Promise<SyncResult<CampaignCompanion[]>> {
  const res = await request<{ companions: CampaignCompanion[] }>(
    `/api/campaigns/${encodeURIComponent(id)}/companions`,
  )
  return res.ok ? { ok: true, data: res.data.companions } : res
}

/** Member: create a companion. Players must assign to a character they own;
 * only the DM may pass null (unassigned pool). */
export function createCampaignCompanion(
  id: string,
  assignedCharacterId: string | null,
  data: CompanionData,
): Promise<SyncResult<CampaignCompanion>> {
  return request<CampaignCompanion>(`/api/campaigns/${encodeURIComponent(id)}/companions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assignedCharacterId, data }),
  })
}

/** DM / author / assignee-owner: co-edit the stat block and/or reassign
 * (players only between their own characters; pool moves are DM-only). */
export function updateCampaignCompanion(
  id: string,
  companionId: string,
  patch: { data?: CompanionData; assignedCharacterId?: string | null },
): Promise<SyncResult<{ ok: true; updatedAt: number }>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/companions/${encodeURIComponent(companionId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

/** Author-or-DM: soft-delete a companion. */
export function deleteCampaignCompanion(id: string, companionId: string): Promise<SyncResult<unknown>> {
  return request(`/api/campaigns/${encodeURIComponent(id)}/companions/${encodeURIComponent(companionId)}`, {
    method: 'DELETE',
  })
}
