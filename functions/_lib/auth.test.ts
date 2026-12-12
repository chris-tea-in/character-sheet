import { describe, expect, it } from 'vitest'
import { forbidden, getEmail, unauthorized, type Env } from './auth'

describe('auth HTTP semantics', () => {
  it('uses 401 for a missing or invalid identity', () => {
    expect(unauthorized().status).toBe(401)
  })

  it('keeps 403 for an authenticated caller without permission', () => {
    expect(forbidden().status).toBe(403)
  })
})

const developmentEnv = {
  DB: {} as D1Database,
  DEV_EMAIL: 'developer@example.com',
  TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
  POLICY_AUD: 'test-audience',
} satisfies Env

describe('getEmail local-development bypass', () => {
  it('rejects DEV_EMAIL on a deployed host', async () => {
    const request = new Request('https://app.example/api/me', {
      headers: { 'x-dev-email': 'attacker@example.com' },
    })

    await expect(getEmail(request, developmentEnv)).resolves.toBeNull()
  })

  it('permits DEV_EMAIL on localhost for Pages local development', async () => {
    const request = new Request('http://localhost:8788/api/me', {
      headers: { 'x-dev-email': 'developer@example.com' },
    })

    await expect(getEmail(request, developmentEnv)).resolves.toBe('developer@example.com')
  })
})
