/**
 * The whole HTTP surface under /api, from the outside.
 *
 * `gateway.test.ts` walks the happy path a desktop app takes: authorize, poll,
 * refresh, read entitlements. This file is the other half — everything that is
 * meant to be REFUSED, and every place two accounts must stay apart. Those are
 * the properties nobody notices when they break, because the app itself never
 * sends a malformed body, never presents another church's token, and never
 * asks for a plan it cannot buy. Someone probing the gateway does all three.
 *
 * The gateway is the only thing between a church's plan and what actually gets
 * spent: everything on the operator's machine can be edited, so a limit only
 * the desktop enforces is not a limit. Each test therefore asserts an effect —
 * a row that did or did not change, a token that stopped working, a seat that
 * was or was not consumed — rather than merely a status code.
 *
 * Requires the dev server and Postgres:
 *
 *   docker compose up -d && npm run dev
 *   npx vitest run tests/api-surface.test.ts
 *
 * Skipped whole when the server is not up. Every row it seeds is prefixed
 * `api-surface-` and removed afterwards, so it can run beside other suites.
 */
import { PrismaClient, type Plan, type SubscriptionStatus } from '@prisma/client'
import Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { catalogFrom } from '../src/lib/plans'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const prisma = new PrismaClient()

/** Decided at module scope: `skipIf` is evaluated during collection. */
const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY ?? ''
const CLERK_ON = Boolean(process.env.CLERK_SECRET_KEY && process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY)

/** Unique to this file and this run, so a parallel suite cannot collide. */
const TAG = `api-surface-${Date.now()}`

/* ------------------------------------------------------------- transport */

interface Reply {
  status: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any
  headers: Headers
}

const send = async (
  method: string,
  path: string,
  init: { body?: unknown; token?: string; headers?: Record<string, string> } = {}
): Promise<Reply> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...init.headers
    },
    // A raw string passes through untouched, so a test can post something that
    // is not JSON at all — which is much of what this file is about.
    body:
      init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
    redirect: 'manual'
  })
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers }
}

const post = (path: string, body?: unknown, token?: string): Promise<Reply> => send('POST', path, { body, token })
const get = (path: string, token?: string): Promise<Reply> => send('GET', path, { token })

/** Polls until the server agrees: its reads of the plan tiers are cached for 30 seconds. */
async function until(what: string, check: () => Promise<boolean>, ms = 45_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!(await check().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`gave up waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

/** Whether the server takes payments: an unsigned checkout is 401 there, and 503 without a Stripe key. */
const SERVER_STRIPE: boolean = up && (await post('/api/v1/billing/checkout', {})).status !== 503

/** Whether the server offers the development sign-in: it answers a bad body 400, and 404 once Clerk is set up. */
const DEV_SIGN_IN: boolean = up && (await post('/api/dev/sign-in', {})).status === 400

/* ---------------------------------------------------------------- seeding */

interface Account {
  userId: string
  orgId: string
  email: string
  clerkId: string
}

const accounts: Account[] = []

/** Stands in for what the Clerk webhook writes on sign-up. */
async function seed(label: string, plan: Plan, status: SubscriptionStatus): Promise<Account> {
  const end = new Date()
  end.setUTCFullYear(end.getUTCFullYear() + 10)
  const clerkId = `${TAG}-${label}`
  const email = `${TAG}-${label}@church.test`

  const user = await prisma.user.create({ data: { clerkId, email, name: `Surface ${label}` } })
  const org = await prisma.organization.create({
    data: {
      name: `Surface ${label} Church`,
      slug: `${TAG}-${label}`,
      subscription: { create: { plan, status, period: 'MONTHLY', currentPeriodEnd: end } }
    }
  })
  await prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } })

  const account = { userId: user.id, orgId: org.id, email, clerkId }
  accounts.push(account)
  return account
}

/** Starts a grant, approves it as the browser would, and polls once. */
async function claim(account: Account, installId: string): Promise<{ deviceCode: string; reply: Reply }> {
  const { body: grant } = await post('/api/v1/device/authorize', {
    deviceName: installId,
    installId,
    platform: 'win32',
    appVersion: '2.0.16'
  })
  // Stamping the grant in the database is exactly what /activate's server
  // action does when a signed-in person approves the code.
  await prisma.deviceCode.update({
    where: { userCode: grant.userCode },
    data: { status: 'APPROVED', userId: account.userId, organizationId: account.orgId }
  })
  return {
    deviceCode: grant.deviceCode,
    reply: await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
  }
}

/**
 * A live session for an account, via the full flow.
 *
 * Re-using an installId is deliberate wherever a test only needs a token:
 * activation upserts the device, so it issues a fresh session without spending
 * another seat against the plan's cap.
 */
async function signIn(account: Account, installId: string): Promise<{ refresh: string; access: string }> {
  const { reply } = await claim(account, installId)
  expect(reply.status, `${installId} could not activate`).toBe(200)
  const refreshed = await post('/api/v1/device/refresh', { refreshToken: reply.body.refreshToken })
  return { refresh: reply.body.refreshToken as string, access: refreshed.body.accessToken as string }
}

/** Pro, three seats: the account most tests speak as. */
let alpha: Account
/** A second church that must never see, or pay for, anything alpha does. */
let beta: Account
/** Standard, two seats — enough to prove the cap comes from the plan. */
let standard: Account
/** Pro on paper, but the card failed. Entitled to Free until it is paid. */
let lapsed: Account
/** Kept apart from the rest: metering asserts on exact counters. */
let meter: Account

let alphaToken = ''
let betaToken = ''
/** Created by the checkout test against real Stripe; removed afterwards. */
let stripeCustomer = ''
const releaseIds: string[] = []

beforeAll(async () => {
  if (!up) return
  alpha = await seed('alpha', 'PRO', 'ACTIVE')
  beta = await seed('beta', 'PRO', 'ACTIVE')
  standard = await seed('standard', 'STANDARD', 'ACTIVE')
  lapsed = await seed('lapsed', 'PRO', 'PAST_DUE')
  meter = await seed('meter', 'PRO', 'ACTIVE')

  alphaToken = (await signIn(alpha, `${TAG}-alpha-1`)).access
  betaToken = (await signIn(beta, `${TAG}-beta-1`)).access
}, 60_000)

afterAll(async () => {
  for (const id of releaseIds) await prisma.release.delete({ where: { id } }).catch(() => undefined)
  // Cascades take memberships, devices, sessions and usage with the org.
  for (const a of accounts) {
    await prisma.organization.delete({ where: { id: a.orgId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: a.userId } }).catch(() => undefined)
  }
  // Grants never attached to an account are not covered by those cascades.
  await prisma.deviceCode.deleteMany({ where: { installId: { startsWith: TAG } } }).catch(() => undefined)
  // A Stripe customer outlives the row it was created from, so it has to go
  // explicitly or every run leaves one behind in the test account.
  if (stripeCustomer && STRIPE_KEY) {
    await new Stripe(STRIPE_KEY).customers.del(stripeCustomer).catch(() => undefined)
  }
  await prisma.$disconnect()
}, 60_000)

/* ------------------------------------------------------------------ shape */

describe.skipIf(!up)('the method surface', () => {
  // A handler reached by a verb it was not written for is how "GET the sign-out
  // endpoint" bugs happen. Every route here answers exactly the verbs it means
  // to, and this pins that none of them has quietly grown another.
  const wrongMethods: Array<[string, string]> = [
    ['GET', '/api/v1/device/authorize'],
    ['GET', '/api/v1/device/token'],
    ['GET', '/api/v1/device/refresh'],
    ['GET', '/api/v1/device/revoke'],
    ['GET', '/api/v1/device/exchange'],
    ['GET', '/api/v1/device/rename'],
    ['PUT', '/api/v1/me'],
    ['DELETE', '/api/v1/me'],
    ['GET', '/api/v1/billing/checkout'],
    ['GET', '/api/v1/billing/portal'],
    ['POST', '/api/v1/releases/latest'],
    ['GET', '/api/v1/devices/some-id'],
    ['POST', '/api/v1/devices/some-id'],
    ['GET', '/api/billing/checkout'],
    ['GET', '/api/billing/portal'],
    ['GET', '/api/dev/sign-in'],
    ['GET', '/api/dev/sign-out'],
    ['GET', '/api/webhooks/stripe']
  ]

  it.each(wrongMethods)('refuses %s %s', async (method, path) => {
    expect((await send(method, path)).status).toBe(405)
  })

  it('keeps the Clerk webhook readable to a reachability probe', async () => {
    // Svix's dashboard GETs an endpoint before it will save it, so this one
    // verb is deliberately open — and answers nothing but its own name.
    const res = await get('/api/webhooks/clerk')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, endpoint: 'clerk-webhook' })
  })

  it('preflights without ever allowing credentials', async () => {
    const res = await send('OPTIONS', '/api/v1/me')
    expect(res.status).toBe(200)
    // The desktop app calls from a file:// origin, so the wildcard is needed.
    // It stays safe only while nothing here is cookie-authenticated: a wildcard
    // plus credentials is the classic way to hand a signed-in browser's data to
    // any page that asks for it.
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('never lets an entitlement snapshot be cached', async () => {
    // A cached snapshot is a plan that outlives its subscription: a proxy
    // holding this for a minute keeps serving a cancelled church its old plan.
    const res = await get('/api/v1/me', alphaToken)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})

/* ------------------------------------------------------------- plan tiers */

describe.skipIf(!up)('the plan catalogue', () => {
  it('is public and cacheable for a minute, unlike everything else here', async () => {
    const res = await get('/api/v1/plans')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=60')
    // The desktop app reads it from a file:// origin, signed in or not.
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    expect((await send('OPTIONS', '/api/v1/plans')).status).toBe(200)
    expect(res.body.ok).toBe(true)
    expect(res.body.version).toMatch(/^[0-9a-f]{8}$/)
  })

  it('lists the tiers on offer, in the shape the app reads, with no Stripe detail', async () => {
    const res = await get('/api/v1/plans')
    const offered = catalogFrom(await prisma.planTier.findMany()).offered()
    expect(res.body.plans.map((p: { id: string }) => p.id)).toEqual(offered.map((p) => p.id))
    for (const plan of res.body.plans) {
      expect(Object.keys(plan).sort(), plan.id).toEqual(
        ['active', 'blurb', 'bullets', 'featured', 'features', 'id', 'limits', 'name', 'order', 'price', 'quoted']
      )
      expect(Object.keys(plan.price).sort()).toEqual(['currency', 'monthly', 'yearly'])
      expect(Object.keys(plan.limits).sort()).toEqual(['aiCredits', 'cloudMinutes', 'creditPeriod', 'devices', 'minutePeriod'])
      expect(plan.active, plan.id).toBe(true)
      expect(['week', 'month', 'lifetime']).toContain(plan.limits.creditPeriod)
      for (const b of plan.bullets) expect(typeof b).toBe('string')
    }
    // Lookup keys are how this server finds a Stripe price; nothing outside it needs them.
    expect(JSON.stringify(res.body)).not.toMatch(/lookup|autosermon_\w+_(monthly|yearly)/)
  })

  it('keeps the entitlement snapshot 1.0.7 reads, and adds the plan detail and the catalogue version', async () => {
    const me = await get('/api/v1/me', alphaToken)
    expect(me.headers.get('cache-control')).toBe('no-store')
    expect(Object.keys(me.body).sort()).toEqual(['active', 'catalogVersion', 'email', 'plan', 'planDetail', 'usage'])
    expect(me.body).toMatchObject({ email: alpha.email, plan: 'pro', active: true })
    expect(Object.keys(me.body.usage).sort()).toEqual(['credits', 'devices', 'minutes', 'since'])
    expect(me.body.planDetail).toMatchObject({ id: 'pro', active: true, limits: { devices: 3 } })
    expect(me.body.catalogVersion).toBe((await get('/api/v1/plans')).body.version)
  })
})

/* ------------------------------------------------------------ credentials */

describe.skipIf(!up)('callers with no credential', () => {
  const guarded: Array<[string, string]> = [
    ['GET', '/api/v1/me'],
    ['POST', '/api/v1/me'],
    ['POST', '/api/billing/checkout'],
    ['POST', '/api/billing/portal'],
    ['POST', '/api/v1/device/rename'],
    ['DELETE', '/api/v1/devices/some-id']
  ]

  it.each(guarded)('refuses %s %s', async (method, path) => {
    const res = await send(method, path, { body: method === 'POST' ? {} : undefined })
    expect(res.status).toBe(401)
  })

  it.skipIf(!STRIPE_KEY)('refuses an unsigned device at the billing routes', async () => {
    for (const path of ['/api/v1/billing/checkout', '/api/v1/billing/portal']) {
      const res = await post(path, { plan: 'pro' })
      expect(res.status, `${path} served an unsigned device`).toBe(401)
      expect(res.body.error).toMatch(/signed out/i)
    }
  })

  it('refuses a bearer token of the right shape but no provenance', async () => {
    // 43 base64url characters, exactly like a real one: the only difference is
    // that nothing issued it.
    expect((await get('/api/v1/me', 'A'.repeat(43))).status).toBe(401)
  })

  it('does not accept a device token as a workspace session', async () => {
    // The two credentials are not interchangeable. The workspace routes are
    // cookie-authenticated; a gateway bearer must buy nothing there, or a
    // stolen device token would let its holder sign every other machine out.
    const device = await prisma.device.findFirst({ where: { organizationId: alpha.orgId } })
    expect(device).toBeTruthy()

    const res = await send('DELETE', `/api/v1/devices/${device!.id}`, { token: alphaToken })
    expect(res.status).toBe(401)

    const after = await prisma.device.findUnique({ where: { id: device!.id } })
    expect(after?.revokedAt, 'the device must still be live').toBeNull()
  })
})

/* --------------------------------------------------------- malformed input */

describe.skipIf(!up)('malformed requests', () => {
  it('refuses a body that is not JSON', async () => {
    for (const path of ['/api/v1/device/authorize', '/api/v1/device/token', '/api/v1/device/refresh']) {
      const res = await post(path, '{ not json')
      expect(res.status, `${path} accepted a broken body`).toBe(400)
      expect(res.body.error).toMatch(/JSON/i)
    }
  })

  it('will not open a grant without an installId to tie it to', async () => {
    // Without one there is nothing to recognise the machine by later, so the
    // grant must not be created at all rather than created half-formed.
    const deviceName = `${TAG}-nameless`
    const res = await post('/api/v1/device/authorize', { deviceName, platform: 'win32' })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/installId/)

    expect(
      await prisma.deviceCode.findFirst({ where: { deviceName } }),
      'a rejected request must leave no grant behind'
    ).toBeNull()
  })

  it('refuses an empty deviceCode rather than matching an arbitrary row', async () => {
    const res = await post('/api/v1/device/token', { deviceCode: '' })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/deviceCode/)
  })

  it('treats a missing or unknown refresh token as signed out', async () => {
    // 401 rather than 400 on purpose: this is the status the desktop app reads
    // as "discard the stored session", and a token nothing issued is that case.
    expect((await post('/api/v1/device/refresh', {})).status).toBe(401)
    expect((await post('/api/v1/device/refresh', { refreshToken: 'B'.repeat(43) })).status).toBe(401)
  })

  it('leaves the ledger alone when the usage report is nonsense', async () => {
    const before = (await get('/api/v1/me', alphaToken)).body.usage

    for (const body of [{ usedCredits: -50 }, { usedCredits: 'plenty' }, { usedMinutes: null }, 'not json at all']) {
      const res = await post('/api/v1/me', body, alphaToken)
      // A junk report still answers with the snapshot: this endpoint doubles as
      // the app's plain entitlement read and must not fail one for the other.
      expect(res.status, `rejected ${JSON.stringify(body)}`).toBe(200)
    }

    const after = (await get('/api/v1/me', alphaToken)).body.usage
    // Negative usage must not become a refund, and a non-number must not become
    // a NaN row: either would let a device edit its own bill.
    expect(after.credits).toBe(before.credits)
    expect(after.minutes).toBe(before.minutes)
  })
})

/* ----------------------------------------------------------- access tokens */

describe.skipIf(!up)('access tokens', () => {
  it('refuses one that has passed its expiry', async () => {
    const { access } = await signIn(alpha, `${TAG}-alpha-2`)
    expect((await get('/api/v1/me', access)).status).toBe(200)

    // Age every live token on the account rather than waiting fifteen minutes.
    await prisma.deviceSession.updateMany({
      where: { organizationId: alpha.orgId, accessExpiresAt: { not: null } },
      data: { accessExpiresAt: new Date(Date.now() - 1000) }
    })

    expect((await get('/api/v1/me', access)).status, 'an expired token must stop working').toBe(401)
    // The shared token was aged along with it; take a fresh one for what follows.
    alphaToken = (await signIn(alpha, `${TAG}-alpha-1`)).access
  })

  it('leaves only one live access token per session', async () => {
    const { refresh, access: first } = await signIn(alpha, `${TAG}-alpha-2`)
    const second = (await post('/api/v1/device/refresh', { refreshToken: refresh })).body.accessToken

    expect(second).not.toBe(first)
    expect((await get('/api/v1/me', second)).status).toBe(200)
    // Refreshing overwrites the stored hash, so a bearer captured earlier in
    // the session dies the moment the app asks for a new one.
    expect((await get('/api/v1/me', first)).status, 'the previous token must not survive').toBe(401)
  })

  it('kills an already-issued access token the instant the device signs out', async () => {
    // The dangerous window: the app holds a bearer for up to fifteen minutes
    // and does not refresh while it is valid, so revocation that only stopped
    // future refreshes would leave a signed-out machine working through a whole
    // service.
    const { refresh, access } = await signIn(alpha, `${TAG}-alpha-2`)
    expect((await get('/api/v1/me', access)).status).toBe(200)

    expect((await post('/api/v1/device/revoke', { refreshToken: refresh })).status).toBe(200)
    expect((await get('/api/v1/me', access)).status, 'revocation must be immediate').toBe(401)

    // Nothing usable may be left on the row either: a stored access hash is a
    // credential, whether or not anything still accepts it.
    const device = await prisma.device.findUnique({
      where: { organizationId_installId: { organizationId: alpha.orgId, installId: `${TAG}-alpha-2` } }
    })
    const revoked = await prisma.deviceSession.findFirst({
      where: { deviceId: device!.id },
      orderBy: { createdAt: 'desc' }
    })
    expect(revoked?.revokedAt).not.toBeNull()
    expect(revoked?.accessHash).toBeNull()
  })

  it('will not mint a new token for a device signed out in the workspace', async () => {
    // Belt and braces: the workspace revokes the device and its sessions in one
    // transaction, and refresh checks the device as well as the session — so
    // losing either half still stops the machine.
    const { refresh } = await signIn(alpha, `${TAG}-alpha-2`)
    const device = await prisma.device.findUnique({
      where: { organizationId_installId: { organizationId: alpha.orgId, installId: `${TAG}-alpha-2` } }
    })
    await prisma.device.update({ where: { id: device!.id }, data: { revokedAt: new Date() } })

    const res = await post('/api/v1/device/refresh', { refreshToken: refresh })
    expect(res.status).toBe(401)
    expect(res.body.error).toMatch(/workspace/i)
  })
})

/* ---------------------------------------------------------- device grants */

describe.skipIf(!up)('device grants', () => {
  it('answers a declined code terminally, so the app stops polling', async () => {
    const { body: grant } = await post('/api/v1/device/authorize', {
      deviceName: 'Declined',
      installId: `${TAG}-declined`,
      platform: 'win32',
      appVersion: '2.0.16'
    })
    // What the Deny button on /activate writes.
    await prisma.deviceCode.update({ where: { userCode: grant.userCode }, data: { status: 'DENIED' } })

    const res = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
    expect(res.status, '403 is terminal; 428 would poll forever').toBe(403)
  })

  it('expires a grant and removes it rather than leaving it claimable', async () => {
    const { body: grant } = await post('/api/v1/device/authorize', {
      deviceName: 'Stale',
      installId: `${TAG}-stale`,
      platform: 'win32',
      appVersion: '2.0.16'
    })
    await prisma.deviceCode.update({
      where: { userCode: grant.userCode },
      data: {
        status: 'APPROVED',
        userId: alpha.userId,
        organizationId: alpha.orgId,
        expiresAt: new Date(Date.now() - 1000)
      }
    })

    const res = await post('/api/v1/device/token', { deviceCode: grant.deviceCode })
    // 410 normally; 404 if another authorize call's housekeeping sweep removed
    // the expired row first. Both are terminal, which is the point.
    expect([410, 404], 'an expired grant must not be claimable').toContain(res.status)
    expect(
      await prisma.deviceCode.findUnique({ where: { userCode: grant.userCode } }),
      'an approved-but-expired grant left in the table is a live credential'
    ).toBeNull()
  })

  it.skipIf(!CLERK_ON)('creates nothing at all for an unverifiable Clerk session', async () => {
    // /device/exchange is the other way in, and the only one where the caller
    // supplies its own proof of identity. If the JWT were read before it were
    // verified, anyone could name a subject and be handed a refresh token.
    const installId = `${TAG}-forged-exchange`
    const forged =
      'eyJhbGciOiJSUzI1NiIsImtpZCI6ImZha2UifQ' +
      '.eyJzdWIiOiJ1c2VyX2ZvcmdlZCIsImV4cCI6OTk5OTk5OTk5OX0' +
      '.bm90LWEtc2lnbmF0dXJl'

    for (const sessionToken of ['garbage', forged]) {
      const res = await post('/api/v1/device/exchange', { sessionToken, installId })
      expect(res.status, `"${sessionToken.slice(0, 12)}" was not rejected`).toBe(401)
      // A bad signature and an expired token read the same to a caller, which
      // is deliberate: the difference only helps someone probing.
      expect(res.body.error).toMatch(/could not be verified/i)
    }

    expect(await prisma.device.findFirst({ where: { installId } }), 'no device may be registered').toBeNull()
  })

  it.skipIf(!CLERK_ON)('asks for both halves before it looks at either', async () => {
    expect((await post('/api/v1/device/exchange', { installId: 'x' })).body.error).toMatch(/sessionToken/)
    expect((await post('/api/v1/device/exchange', { sessionToken: 'x' })).body.error).toMatch(/installId/)
    expect((await post('/api/v1/device/exchange', 'nope')).status).toBe(400)
  })
})

/* ------------------------------------------------------ tenancy separation */

describe.skipIf(!up)('a device renames itself', () => {
  const alphaRow = () =>
    prisma.device.findFirst({ where: { organizationId: alpha.orgId, installId: `${TAG}-alpha-1` } })

  it('changes its own row, and the name is cleaned and bounded', async () => {
    const res = await post('/api/v1/device/rename', { name: '  Sound\u0007 desk   PC  ' }, alphaToken)
    expect(res.status).toBe(200)
    expect(res.body.name).toBe('Sound desk PC')
    expect((await alphaRow())?.name).toBe('Sound desk PC')

    const long = await post('/api/v1/device/rename', { name: 'x'.repeat(200) }, alphaToken)
    expect(long.body.name).toHaveLength(80)
  })

  it('refuses an empty name and leaves the row alone', async () => {
    const before = (await alphaRow())?.name
    const res = await post('/api/v1/device/rename', { name: '   ' }, alphaToken)
    expect(res.status).toBe(400)
    expect((await alphaRow())?.name).toBe(before)
  })

  it("cannot rename another church's device, whatever the body says", async () => {
    const before = await prisma.device.findFirst({ where: { organizationId: beta.orgId } })
    await post('/api/v1/device/rename', { name: 'Taken over', id: before?.id, deviceId: before?.id }, alphaToken)
    const after = await prisma.device.findFirst({ where: { organizationId: beta.orgId } })
    expect(after?.name).toBe(before?.name)
  })
})

describe.skipIf(!up)('one church cannot reach another', () => {
  it('shows each device only its own account', async () => {
    const a = await get('/api/v1/me', alphaToken)
    const b = await get('/api/v1/me', betaToken)

    expect(a.body.email).toBe(alpha.email)
    expect(b.body.email).toBe(beta.email)
    // Device counts are per-organization, not a global tally.
    expect(b.body.usage.devices).toBe(1)
  })

  it('charges usage to the token holder, whatever the body claims', async () => {
    // The organization comes from the token and nowhere else. An implementation
    // that read it from the body would let any device bill its consumption to a
    // church it has never been near.
    const before = (await get('/api/v1/me', betaToken)).body.usage.credits

    const res = await post(
      '/api/v1/me',
      { usedCredits: 9, organizationId: beta.orgId, userId: beta.userId },
      alphaToken
    )
    expect(res.status).toBe(200)

    expect((await get('/api/v1/me', betaToken)).body.usage.credits, 'beta was billed for alpha').toBe(before)
    expect(await prisma.usageEvent.count({ where: { organizationId: beta.orgId } })).toBe(0)
    expect(await prisma.usageEvent.count({ where: { organizationId: alpha.orgId } })).toBeGreaterThan(0)
  })

  it.skipIf(!STRIPE_KEY)(
    'binds a checkout to the caller, and grants nothing by itself',
    async () => {
      const res = await post('/api/v1/billing/checkout', { plan: 'pro' }, alphaToken)
      expect(res.status).toBe(200)
      expect(res.body.url).toMatch(/^https:\/\/checkout\.stripe\.com\//)

      const mine = await prisma.subscription.findUnique({ where: { organizationId: alpha.orgId } })
      stripeCustomer = mine?.stripeCustomerId ?? ''
      expect(stripeCustomer, 'the customer is created lazily, on first checkout').toBeTruthy()

      // Stripe's own copy has to agree about who is paying: every later webhook
      // attributes by this, so a mis-stamped customer pays the wrong church.
      const customer = await new Stripe(STRIPE_KEY).customers.retrieve(stripeCustomer)
      expect((customer as Stripe.Customer).metadata.organizationId).toBe(alpha.orgId)

      // Starting a checkout is not paying for one. Only the signed webhook may
      // move a plan, and nothing about this request may reach another account.
      expect(mine?.plan).toBe('PRO')
      const theirs = await prisma.subscription.findUnique({ where: { organizationId: beta.orgId } })
      expect(theirs?.stripeCustomerId, 'beta must be untouched').toBeNull()
    },
    30_000
  )

  it.skipIf(!STRIPE_KEY)(
    'opens the portal only for an account that has paid',
    async () => {
      // beta has never checked out, so there is no customer to open a portal
      // for — and 409 is what tells the app to offer checkout instead.
      const none = await post('/api/v1/billing/portal', {}, betaToken)
      expect(none.status).toBe(409)
      expect(none.body.error).toMatch(/billing history/i)

      // alpha checked out in the previous test, so it has one.
      const mine = await post('/api/v1/billing/portal', {}, alphaToken)
      expect(mine.status).toBe(200)
      expect(mine.body.url).toMatch(/^https:\/\/billing\.stripe\.com\//)
    },
    30_000
  )

  it.skipIf(!STRIPE_KEY)('refuses to sell a plan that is not for sale', async () => {
    // Scale is deliberately unsellable — anything past Pro is a conversation —
    // and Free is not a purchase. The match is exact, so a case-shifted id
    // cannot slip past either.
    for (const plan of ['free', 'scale', 'PRO', 'enterprise', '']) {
      const res = await post('/api/v1/billing/checkout', { plan }, alphaToken)
      expect(res.status, `${plan || '(empty)'} was sellable`).toBe(400)
      expect(res.body.error).toMatch(/cannot be bought/i)
    }
  })

  it.skipIf(!STRIPE_KEY)('checks the cookie session before it reads the body', async () => {
    // The workspace-facing pair answer to a Clerk session, not a device token.
    // Auth is decided first, so a signed-out caller learns nothing about what
    // the route would have accepted.
    for (const path of ['/api/billing/checkout', '/api/billing/portal']) {
      const res = await post(path, '{ not json')
      expect(res.status, path).toBe(401)
      expect(res.body.error).toMatch(/sign in/i)
    }
  })
})

/* ------------------------------------------------------------- device caps */

describe.skipIf(!up)('the device cap at activation', () => {
  it('covers exactly the seats the plan names, then stops', async () => {
    expect((await claim(standard, `${TAG}-std-1`)).reply.status).toBe(200)
    expect((await claim(standard, `${TAG}-std-2`)).reply.status).toBe(200)

    const third = await claim(standard, `${TAG}-std-3`)
    expect(third.reply.status).toBe(409)
    // The message has to name the plan and the number, or the operator has no
    // idea what to do about it.
    expect(third.reply.body.error).toContain('Standard')
    expect(third.reply.body.error).toContain('2 devices')

    // The refused machine must not be registered anyway.
    expect(await prisma.device.count({ where: { organizationId: standard.orgId, revokedAt: null } })).toBe(2)

    // And its grant is spent, so the app reports the refusal instead of
    // polling on in the belief that a browser is about to approve it.
    const again = await post('/api/v1/device/token', { deviceCode: third.deviceCode })
    expect(again.status).not.toBe(428)
    expect(again.status).toBeGreaterThanOrEqual(400)
  })

  it('does not charge a seat for a machine already on the account', async () => {
    // Signing in again on the same install — a reinstall, a restart, a second
    // browser approval — must reuse the row rather than consume the last seat
    // and lock the church out of its own second machine.
    const before = await prisma.device.count({ where: { organizationId: standard.orgId, revokedAt: null } })
    expect((await claim(standard, `${TAG}-std-1`)).reply.status).toBe(200)
    expect(await prisma.device.count({ where: { organizationId: standard.orgId, revokedAt: null } })).toBe(before)
  })

  it('frees the seat when a device is signed out', async () => {
    const device = await prisma.device.findUnique({
      where: { organizationId_installId: { organizationId: standard.orgId, installId: `${TAG}-std-2` } }
    })
    await prisma.device.update({ where: { id: device!.id }, data: { revokedAt: new Date() } })

    // A seat that never came back would make "sign out this device" a one-way
    // door, and replacing a laptop would mean an upgrade.
    expect((await claim(standard, `${TAG}-std-replacement`)).reply.status).toBe(200)
    expect(await prisma.device.count({ where: { organizationId: standard.orgId, revokedAt: null } })).toBe(2)
  })

  it('caps a lapsed subscription at the Free allowance', async () => {
    // The account is PRO on paper but PAST_DUE, and /api/v1/me already says as
    // much: plan free, active false. The seat cap has to agree — a seat is what
    // draws on the allowance, so an account entitled to one device must not
    // keep three merely because the plan column still reads PRO.
    const first = await claim(lapsed, `${TAG}-lapsed-1`)
    expect(first.reply.status).toBe(200)

    const refreshed = await post('/api/v1/device/refresh', { refreshToken: first.reply.body.refreshToken })
    const me = await get('/api/v1/me', refreshed.body.accessToken)
    expect(me.body.plan, 'a lapsed subscription is entitled to Free').toBe('free')
    expect(me.body.active).toBe(false)

    const second = await claim(lapsed, `${TAG}-lapsed-2`)
    expect(second.reply.status, 'Free covers one device, so the second must be refused').toBe(409)
  })
})

/* ---------------------------------------------------------------- metering */

describe.skipIf(!up)('usage metering', () => {
  // Each test meters through its own device: the idempotency key is derived
  // from the device, so sharing one would make these interfere by design.

  it('records credits and minutes against the reporting device', async () => {
    const token = (await signIn(meter, `${TAG}-meter-1`)).access
    const before = (await get('/api/v1/me', token)).body.usage

    const res = await post('/api/v1/me', { usedCredits: 6, usedMinutes: 2 }, token)
    expect(res.status).toBe(200)
    expect(res.body.usage.credits).toBe(before.credits + 6)
    expect(res.body.usage.minutes).toBe(before.minutes + 2)

    // Transcription is stored in seconds and reported in minutes; a unit slip
    // here is a sixtyfold billing error in one direction or the other.
    const event = await prisma.usageEvent.findFirst({
      where: { organizationId: meter.orgId, kind: 'TRANSCRIPTION' },
      orderBy: { createdAt: 'desc' }
    })
    expect(event?.quantity).toBe(120)
    expect(event?.deviceId, 'usage is attributed to the device that reported it').toBeTruthy()
  })

  it('does not charge a retry of the same report twice', async () => {
    // The case the idempotency key exists for: the device sends a report, the
    // response is dropped, and it sends the same report again.
    const token = (await signIn(meter, `${TAG}-meter-2`)).access
    const first = await post('/api/v1/me', { usedCredits: 5 }, token)
    const retry = await post('/api/v1/me', { usedCredits: 5 }, token)
    expect(retry.body.usage.credits).toBe(first.body.usage.credits)
  })

  it('charges a second, different report made in the same hour', async () => {
    // The other side of that coin. The desktop clears its unreported counter
    // the moment this answers 200, so anything the gateway declines to record
    // is gone for good — and the app syncs on a timer and again on window
    // focus, which is many separate reports within one hour.
    const token = (await signIn(meter, `${TAG}-meter-3`)).access
    const hour = new Date().toISOString().slice(0, 13)
    const before = (await get('/api/v1/me', token)).body.usage.credits

    const first = await post('/api/v1/me', { usedCredits: 3 }, token)
    const second = await post('/api/v1/me', { usedCredits: 8 }, token)

    // Give up rather than fail if the clock rolled between the two calls: the
    // idempotency key is bucketed by the hour, so a boundary proves nothing.
    if (new Date().toISOString().slice(0, 13) !== hour) return

    expect(first.body.usage.credits).toBe(before + 3)
    expect(second.body.usage.credits, 'the second report was dropped, not charged').toBe(before + 11)
  })

  it('refuses an out-of-range quantity instead of failing on it', async () => {
    // Nothing the device sends may be trusted, the size of a number included.
    // A quantity past what the column holds has to be turned away on the way
    // in: a 500 tells the app the network is at fault, so it keeps the usage
    // pending and retries the same poisoned value forever.
    const token = (await signIn(meter, `${TAG}-meter-3`)).access
    const res = await post('/api/v1/me', { usedCredits: 3_000_000_000 }, token)
    expect(res.status, 'a client-supplied number must not crash the gateway').toBeLessThan(500)
  })
})

/* ------------------------------------------------------- the dev sign-in */

describe.skipIf(!up)('the development sign-in', () => {
  it.skipIf(!CLERK_ON)('is refused outright while real authentication is configured', async () => {
    // This endpoint signs anyone in as any email. It exists for a clone with no
    // Clerk keys; answering on a deployment that has them would let every
    // visitor become any account by knowing its address.
    const email = `${TAG}-backdoor@church.test`
    const res = await post('/api/dev/sign-in', { email })

    expect(res.status).toBe(404)
    expect(await prisma.user.findUnique({ where: { email } }), 'it must not provision anyone').toBeNull()
  })

  it('signs out idempotently, whether or not anyone was signed in', async () => {
    // The app clears its own state regardless, so this must never fail loudly.
    expect((await post('/api/dev/sign-out', {})).status).toBe(200)
    expect((await post('/api/dev/sign-out', {})).status).toBe(200)
  })
})

/* ------------------------------------------------------------ clerk webhook */

describe.skipIf(!up)('the Clerk webhook', () => {
  it('will not act on a payload it cannot verify', async () => {
    // This handler creates and deletes accounts. Unsigned, it would be a public
    // endpoint for deleting any church by Clerk id.
    const body = { type: 'user.deleted', data: { id: alpha.clerkId } }

    const bare = await post('/api/webhooks/clerk', body)
    expect(bare.status).toBe(400)
    expect(bare.body.error).toMatch(/svix/i)

    const signed = await send('POST', '/api/webhooks/clerk', {
      body,
      headers: {
        'svix-id': `msg_${TAG}`,
        'svix-timestamp': String(Math.floor(Date.now() / 1000)),
        'svix-signature': 'v1,bm90LWEtc2lnbmF0dXJl'
      }
    })
    expect(signed.status).toBe(401)
    expect(signed.body.error).toMatch(/verification failed/i)

    expect(await prisma.user.findUnique({ where: { id: alpha.userId } }), 'the account survives').toBeTruthy()
  })
})

/* ----------------------------------------------------------------- releases */

describe.skipIf(!up)('release resolution', () => {
  it('needs a platform before it will resolve anything', async () => {
    expect((await get('/api/v1/releases/latest')).status).toBe(400)
  })

  it('redirects to the newest build on the channel that was asked for', async () => {
    const channel = `${TAG}-channel`
    const older = await prisma.release.create({
      data: {
        version: '2.0.1',
        platform: 'LINUX',
        arch: 'x64',
        channel,
        fileKey: `${TAG}/older.AppImage`,
        fileSize: 1,
        sha512: 'older',
        publishedAt: new Date(Date.now() - 86_400_000)
      }
    })
    const newer = await prisma.release.create({
      data: {
        version: '2.0.2',
        platform: 'LINUX',
        arch: 'x64',
        channel,
        fileKey: `${TAG}/newer.AppImage`,
        fileSize: 1,
        sha512: 'newer'
      }
    })
    releaseIds.push(older.id, newer.id)

    const res = await send('GET', `/api/v1/releases/latest?platform=linux&channel=${channel}`)
    expect(res.status).toBe(302)
    // The in-app updater follows this blindly, so resolving to the older build
    // would downgrade every machine on the channel.
    expect(res.headers.get('location')).toContain(`${TAG}/newer.AppImage`)

    // A build published on one channel must not leak onto another,
    expect((await send('GET', `/api/v1/releases/latest?platform=linux&channel=${channel}-beta`)).status).toBe(404)
    // nor onto another platform.
    expect((await send('GET', `/api/v1/releases/latest?platform=macos&channel=${channel}`)).status).toBe(404)
  })
})

describe.skipIf(!up)('cloud transcription', () => {
  /*
   * Sold by the hour on the pricing page, metered in the workspace, and for a
   * long time not implemented: the app posted audio at a route that did not
   * exist. These check the gate rather than the transcription itself, which
   * needs a real speech provider and a real key.
   */
  const wav = (): Blob => {
    // A canonical 44-byte header over a second of 16 kHz mono silence, which
    // is what the desktop app sends.
    const rate = 16_000
    const samples = rate
    const body = new Uint8Array(44 + samples * 2)
    const view = new DataView(body.buffer)
    const ascii = (at: number, s: string): void => {
      for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i))
    }
    ascii(0, 'RIFF')
    view.setUint32(4, 36 + samples * 2, true)
    ascii(8, 'WAVEfmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, rate, true)
    view.setUint32(28, rate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    ascii(36, 'data')
    view.setUint32(40, samples * 2, true)
    return new Blob([body], { type: 'audio/wav' })
  }

  const post = async (token: string | null): Promise<Response> => {
    const form = new FormData()
    form.append('file', wav(), 'audio.wav')
    form.append('model', 'autosermon-live')
    return fetch(`${BASE}/api/v1/audio/transcriptions`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: form
    })
  }

  it('exists, so the app has somewhere to send audio', async () => {
    const res = await post(null)
    expect(res.status, 'a missing route would 404').not.toBe(404)
  })

  it('refuses audio from a caller with no device token', async () => {
    const res = await post(null)
    expect(res.status).toBe(401)
  })

  it('refuses a token that is not a session', async () => {
    const res = await post('not-a-real-access-token')
    expect(res.status).toBe(401)
  })
})

/* ---------------------------------------------------- a tier switched off */

describe.skipIf(!up)('a tier switched off', () => {
  /*
   * Standard is switched off in the table for these, the way the owner would,
   * and put back afterwards. Waiting out every cached read of the tiers is
   * part of putting it back, so the next suite sees the table as it was.
   */
  let wasActive = true

  beforeAll(async () => {
    wasActive = (await prisma.planTier.findUnique({ where: { id: 'standard' } }))?.active ?? true
    await prisma.planTier.update({ where: { id: 'standard' }, data: { active: false } })
  })

  afterAll(async () => {
    await prisma.planTier.update({ where: { id: 'standard' }, data: { active: wasActive } })
    await new Promise((resolve) => setTimeout(resolve, 31_000))
  }, 60_000)

  it('leaves the public catalogue', async () => {
    await until('the catalogue to drop Standard', async () =>
      (await get('/api/v1/plans')).body.plans.every((p: { id: string }) => p.id !== 'standard')
    )
    expect((await get('/api/v1/plans')).body.plans.map((p: { id: string }) => p.id)).toContain('pro')
  }, 60_000)

  it.skipIf(!SERVER_STRIPE)('is refused at checkout from the app, in words that say why', async () => {
    // Checkout reads the table fresh, so no cached page can still sell it.
    for (const period of ['monthly', 'yearly']) {
      const res = await post('/api/v1/billing/checkout', { plan: 'standard', period }, alphaToken)
      expect(res.status, period).toBe(400)
      expect(res.body.error).toBe('Standard is no longer offered. Choose another plan.')
    }
    // Unknown and quoted tiers read as they always have.
    expect((await post('/api/v1/billing/checkout', { plan: 'enterprise' }, alphaToken)).body.error).toBe(
      'That plan cannot be bought.'
    )
  })

  it.skipIf(!SERVER_STRIPE || !DEV_SIGN_IN)('is refused at checkout from the workspace too', async () => {
    const signedIn = await fetch(`${BASE}/api/dev/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: standard.email })
    })
    const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0]
    const res = await fetch(`${BASE}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ plan: 'standard', period: 'monthly' })
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe('Standard is no longer offered. Choose another plan.')
  })

  it('keeps the church on it: /me still names it, and its seats still count', async () => {
    // Reusing an install takes no seat, so this is still the cap from the device tests.
    const token = (await signIn(standard, `${TAG}-std-1`)).access
    await until('/me to say Standard is no longer offered', async () => (await get('/api/v1/me', token)).body.planDetail.active === false)

    const me = await get('/api/v1/me', token)
    expect(me.body).toMatchObject({ plan: 'standard', active: true })
    expect(me.body.planDetail).toMatchObject({
      id: 'standard',
      name: 'Standard',
      active: false,
      limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month' }
    })
    expect(me.body.planDetail.features).toEqual(expect.arrayContaining(['webOutput', 'proPresenter']))

    const third = await claim(standard, `${TAG}-std-off`)
    expect(third.reply.status).toBe(409)
    expect(third.reply.body.error).toContain('Standard plan covers 2 devices')
  }, 60_000)
})
