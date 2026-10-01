/**
 * Gateway API, against the running dev server and a real Postgres.
 *
 * These are the endpoints the desktop app depends on to sign in and to know
 * what it is allowed to spend, so they are exercised over HTTP rather than by
 * calling the handlers directly — the wire behaviour (status codes especially)
 * is the contract.
 *
 *   docker compose up -d && npm run dev
 *   npm test
 *
 * Skipped automatically when the server is not up, so `npm test` still works
 * for the plan-drift check alone.
 */
import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const prisma = new PrismaClient()

/**
 * Reachability is decided at module scope, not in beforeAll: `it.skipIf` is
 * evaluated while tests are collected, which happens before any hook runs.
 */
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

const EMAIL = `gateway-test-${Date.now()}@church.test`
const FREE_EMAIL = `gateway-free-${Date.now()}@church.test`
/** Pro, so the suite can claim several devices without tripping the cap. */
let orgId = ''
let userId = ''
/** A separate Free account, purely to prove the device cap is enforced. */
let freeOrgId = ''
let freeUserId = ''

const post = async (path: string, body: unknown, token?: string): Promise<{ status: number; body: any }> => {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

const get = async (path: string, token?: string): Promise<{ status: number; body: any }> => {
  const res = await fetch(`${BASE}${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

/** Approves a pending grant the way the browser half of the flow does. */
const approve = async (userCode: string, free = false): Promise<void> => {
  await prisma.deviceCode.update({
    where: { userCode },
    data: {
      status: 'APPROVED',
      userId: free ? freeUserId : userId,
      organizationId: free ? freeOrgId : orgId
    }
  })
}

/**
 * A working access token, created once and reused.
 *
 * Every claim consumes a device slot, and the plan caps those — a helper that
 * ran the whole flow per test would exhaust the allowance and start getting
 * 409s that look like unrelated failures.
 */
let sharedToken: string | null = null
const session = async (): Promise<string> => {
  if (sharedToken) return sharedToken
  const grant = await startFlow('install-shared-session', 'Shared Session')
  await approve(grant.userCode)
  const { body: claimed } = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
  const { body: refreshed } = await post('/api/v1/device/refresh', { refreshToken: claimed.refreshToken })
  sharedToken = refreshed.accessToken as string
  return sharedToken
}

const startFlow = async (installId: string, name = 'Test Device') => {
  const { body } = await post('/api/v1/device/authorize', {
    deviceName: name,
    installId,
    platform: 'darwin',
    appVersion: '2.0.16'
  })
  return body as { deviceCode: string; userCode: string; verificationUrl: string; expiresIn: number }
}

beforeAll(async () => {
  if (!up) return

  // Stand in for what the Clerk webhook creates on sign-up.
  const end = new Date()
  end.setUTCFullYear(end.getUTCFullYear() + 10)
  const user = await prisma.user.create({
    data: { clerkId: `test_${Date.now()}`, email: EMAIL, name: 'Gateway Test' }
  })
  const org = await prisma.organization.create({
    data: {
      name: 'Gateway Test Church',
      slug: `gateway-test-${Date.now()}`,
      subscription: { create: { plan: 'PRO', status: 'ACTIVE', period: 'MONTHLY', currentPeriodEnd: end } }
    }
  })
  await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } })
  userId = user.id
  orgId = org.id

  const freeUser = await prisma.user.create({
    data: { clerkId: `test_free_${Date.now()}`, email: FREE_EMAIL, name: 'Free Test' }
  })
  const freeOrg = await prisma.organization.create({
    data: {
      name: 'Gateway Free Church',
      slug: `gateway-free-${Date.now()}`,
      subscription: { create: { plan: 'FREE', status: 'ACTIVE', period: 'MONTHLY', currentPeriodEnd: end } }
    }
  })
  await prisma.membership.create({
    data: { userId: freeUser.id, organizationId: freeOrg.id, role: 'OWNER' }
  })
  freeUserId = freeUser.id
  freeOrgId = freeOrg.id
})

afterAll(async () => {
  for (const id of [orgId, freeOrgId]) {
    if (id) await prisma.organization.delete({ where: { id } }).catch(() => undefined)
  }
  for (const id of [userId, freeUserId]) {
    if (id) await prisma.user.delete({ where: { id } }).catch(() => undefined)
  }
  await prisma.$disconnect()
})

describe('device authorization', () => {
  it.skipIf(!up)('issues a short code and a secret the app alone holds', async () => {
    const grant = await startFlow('install-flow-1')
    expect(grant.deviceCode.length).toBeGreaterThan(20)
    // Read aloud across a room, so it avoids ambiguous characters.
    expect(grant.userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    expect(grant.verificationUrl).toContain('/activate?code=')
    expect(grant.expiresIn).toBeGreaterThan(60)
  })

  it.skipIf(!up)('answers 428 while the browser has not approved yet', async () => {
    const grant = await startFlow('install-flow-2')
    const res = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
    // 428 is the app's signal to keep polling; anything else is terminal.
    expect(res.status).toBe(428)
    expect(res.body.error).toBe('authorization_pending')
  })

  it.skipIf(!up)('exchanges an approved code for a refresh token exactly once', async () => {
    const grant = await startFlow('install-flow-3')
    await approve(grant.userCode)

    const first = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
    expect(first.status).toBe(200)
    expect(first.body.refreshToken).toBeTruthy()

    // A captured code must not be replayable into a second session.
    const replay = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
    expect(replay.status).toBe(409)
  })

  it.skipIf(!up)('rejects an unknown device code rather than hanging', async () => {
    const res = await post('/api/v1/device/token', { deviceCode: 'not-a-real-code' })
    expect(res.status).toBe(404)
  })
})

describe('tokens and entitlements', () => {
  it.skipIf(!up)('refreshes into a short-lived access token', async () => {
    const grant = await startFlow('install-token-1')
    await approve(grant.userCode)
    const { body: claimed } = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })

    const res = await post('/api/v1/device/refresh', { refreshToken: claimed.refreshToken })
    expect(res.status).toBe(200)
    expect(res.body.accessToken).toBeTruthy()
    // Short by design: a leaked access token should stop working quickly.
    expect(res.body.expiresIn).toBeLessThanOrEqual(900)
  })

  it.skipIf(!up)('returns the entitlement snapshot the desktop app mirrors', async () => {
    const me = await get('/api/v1/me', await session())
    expect(me.status).toBe(200)
    expect(me.body.email).toBe(EMAIL)
    expect(me.body.plan).toBe('pro')
    expect(me.body.active).toBe(true)
    expect(me.body.usage).toMatchObject({ credits: expect.any(Number), minutes: expect.any(Number) })
  })

  it.skipIf(!up)('refuses an unauthenticated read', async () => {
    const res = await get('/api/v1/me')
    expect(res.status).toBe(401)
  })

  it.skipIf(!up)('refuses a made-up bearer token', async () => {
    const res = await get('/api/v1/me', 'not-a-real-token')
    expect(res.status).toBe(401)
  })
})

describe('usage metering', () => {
  it.skipIf(!up)('records reported usage and does not double-charge a retry', async () => {
    const token = await session()
    const before = (await get('/api/v1/me', token)).body.usage.credits

    const first = await post('/api/v1/me', { usedCredits: 12 }, token)
    expect(first.status).toBe(200)
    expect(first.body.usage.credits).toBe(before + 12)

    // The device retries after a dropped response; the ledger must not move.
    const retry = await post('/api/v1/me', { usedCredits: 12 }, token)
    expect(retry.body.usage.credits, 'a retry must not be charged twice').toBe(first.body.usage.credits)
    expect(retry.body.usage.minutes).toBe(first.body.usage.minutes)
  })

  it.skipIf(!up)('meters a lifetime allowance without overflowing the date column', async () => {
    // Free transcription minutes are a lifetime window; a naive "end of time"
    // sentinel is out of range for Postgres and used to 500 here.
    const res = await post('/api/v1/me', { usedMinutes: 5 }, await session())
    expect(res.status).toBe(200)
    expect(res.body.usage.minutes).toBeGreaterThan(0)
  })
})

describe('device limits and revocation', () => {
  it.skipIf(!up)('refuses a device beyond the plan allowance, naming the plan', async () => {
    // Run against the Free account, which covers exactly one device.
    const first = await startFlow('install-limit-a', 'First Machine')
    await approve(first.userCode, true)
    expect((await post('/api/v1/device/token', { deviceCode: first.deviceCode })).status).toBe(200)

    const second = await startFlow('install-limit-b', 'Second Machine')
    await approve(second.userCode, true)
    const res = await post('/api/v1/device/token', { deviceCode: second.deviceCode })

    expect(res.status).toBe(409)
    expect(res.body.error).toContain('Free')
    expect(res.body.error).toContain('1 device')
  })

  it.skipIf(!up)('revoking stops the device refreshing immediately', async () => {
    // Re-uses an installId this suite has already activated: re-claiming
    // upserts the existing device rather than consuming another slot, which
    // would trip the plan cap and fail for the wrong reason.
    const grant = await startFlow('install-flow-3')
    await approve(grant.userCode)
    const { body: claimed } = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })

    expect((await post('/api/v1/device/refresh', { refreshToken: claimed.refreshToken })).status).toBe(200)

    await post('/api/v1/device/revoke', { refreshToken: claimed.refreshToken })

    const after = await post('/api/v1/device/refresh', { refreshToken: claimed.refreshToken })
    expect(after.status, 'a revoked session must stop refreshing').toBe(401)
  })

  it.skipIf(!up)('revoking is safe to call twice', async () => {
    const res = await post('/api/v1/device/revoke', { refreshToken: 'already-gone' })
    expect(res.status).toBe(200)
  })
})

describe('releases', () => {
  it.skipIf(!up)('says plainly that nothing is published yet', async () => {
    const res = await get('/api/v1/releases/latest?platform=macos')
    // Better a clear 404 than a redirect to a file that does not exist.
    expect(res.status).toBe(404)
    expect(res.body.error).toContain('published')
    // Named as people name it, with no channel jargon for the main channel.
    expect(res.body.error).toBe('No macOS build has been published yet.')
  })

  it.skipIf(!up)('rejects an unknown platform', async () => {
    const res = await get('/api/v1/releases/latest?platform=amiga')
    expect(res.status).toBe(400)
  })
})
