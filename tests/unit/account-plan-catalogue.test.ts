/**
 * The account service's side of the plan table (src/main/services/account.ts):
 * when it reads /api/v1/plans, what it keeps, and what it leaves alone.
 *
 * Driven through the module itself, against a fake gateway on `fetch` and a
 * profile directory of its own, so account.json is the real file. The clock
 * is the test's, because the only thing between a /me that names a new list
 * and a loop of reads is a minute's floor.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import { PLANS, PLAN_IDS, emptyUsage, type AccountState } from '../../src/shared/entitlements'
import { wirePlan, type WirePlan } from '../../src/shared/plan-catalog'

/** vi.waitFor with 5 s, not 1: the whole suite at once kept a read waiting past the second (13 Dec). */
const waitLong = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 5000 })

const hoisted = vi.hoisted(() => ({
  focus: [] as Array<() => void>,
  warn: [] as string[]
}))

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: () => void) => {
      if (event === 'browser-window-focus') hoisted.focus.push(listener)
    },
    getVersion: () => '9.9.9'
  },
  shell: { openExternal: async () => undefined },
  safeStorage: { isEncryptionAvailable: () => false }
}))

vi.mock('../../src/main/log', () => ({
  log: {
    debug: () => undefined,
    info: () => undefined,
    warn: (message: string) => void hoisted.warn.push(message),
    error: () => undefined
  }
}))

const GATEWAY = 'http://gateway.test'

const seeded = (): WirePlan[] => PLAN_IDS.map((id) => wirePlan(PLANS[id]))
const noStandard = (): WirePlan[] => seeded().filter((p) => p.id !== 'standard')
const standardOff = (): WirePlan => ({ ...wirePlan(PLANS.standard), active: false })

/** What the fake gateway answers. `plans: null` is a server from before the plan table. */
interface Gateway {
  plans: { version: string; plans: WirePlan[] } | null
  plan: string
  planDetail?: WirePlan
  /** What /me names, when it should differ from the list served. */
  catalogVersion?: string
  /** /api/v1/plans takes the request and never answers, as a stalled proxy does. */
  stall?: boolean
  plansRead: number
  meRead: number
}

let gw: Gateway
let now = 1_800_000_000_000
let root = ''
let mod: ServiceModule | null = null
let handlers = new Map<string, (...args: unknown[]) => unknown>()
let events: AccountState[] = []
/** The other services, where the account puts its own handle. */
let services: Partial<ServiceContext['services']> = {}

const respond = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  gw = { plans: null, plan: 'free', plansRead: 0, meRead: 0 }
  now = 1_800_000_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  hoisted.focus.length = 0
  hoisted.warn.length = 0
  process.env.AUTOSERMON_GATEWAY = GATEWAY
  // Baked in at build time (src/main/version.ts); the sign-in sends it.
  vi.stubGlobal('__APP_VERSION__', '9.9.9')
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    if (path === '/api/v1/device/refresh') return respond(200, { accessToken: 'access', expiresIn: 3600 })
    if (path === '/api/v1/device/revoke') return respond(200, { ok: true })
    if (path === '/api/v1/me') {
      gw.meRead += 1
      return respond(200, {
        email: 'media@church.test',
        plan: gw.plan,
        active: true,
        usage: { ...emptyUsage(), since: new Date().toISOString(), devices: 1 },
        ...(gw.planDetail ? { planDetail: gw.planDetail } : {}),
        ...(gw.plans ? { catalogVersion: gw.catalogVersion ?? gw.plans.version } : {})
      })
    }
    if (path === '/api/v1/plans') {
      gw.plansRead += 1
      if (gw.stall) {
        return new Promise((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')))
        )
      }
      if (gw.plans) return respond(200, { ok: true, ...gw.plans })
      return new Response('<!DOCTYPE html><html><title>404: This page could not be found.</title></html>', {
        status: 404,
        headers: { 'content-type': 'text/html' }
      })
    }
    return respond(404, { error: `no route for ${path}` })
  })
})

afterEach(async () => {
  vi.useRealTimers()
  await mod?.dispose?.()
  mod = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.AUTOSERMON_GATEWAY
  if (root) rmSync(root, { recursive: true, force: true })
  root = ''
})

/** A fresh account module on a profile holding `file` (and a sign-in, unless told otherwise). */
async function start(file?: unknown, signedIn = true): Promise<void> {
  root = mkdtempSync(join(tmpdir(), 'autosermon-unit-plans-'))
  if (file !== undefined) writeFileSync(join(root, 'account.json'), JSON.stringify(file), 'utf8')
  if (signedIn) writeFileSync(join(root, 'account.token'), JSON.stringify({ enc: false, v: 'refresh' }), 'utf8')
  vi.resetModules()
  mod = (await import('../../src/main/services/account')).default
  handlers = new Map()
  events = []
  services = {}
  await mod.register({
    paths: { root },
    handle: (key: string, handler: (...args: unknown[]) => unknown) => void handlers.set(key, handler),
    emit: (event: { type: string; account?: AccountState }) => {
      if (event.type === 'account:changed' && event.account) events.push(event.account)
    },
    toast: () => undefined,
    settings: () => ({ account: { deviceName: 'Desk', deviceId: 'device-1', checkIn: false } }),
    patchSettings: async () => undefined,
    onSettingsChanged: () => () => undefined,
    services
  } as unknown as ServiceContext)
  await mod.ready?.()
}

const call = <T>(key: string, ...args: unknown[]): Promise<T> => Promise.resolve(handlers.get(key)!(...args) as T)
const state = (): Promise<AccountState> => call<AccountState>('account:state')
const onDisk = (): Record<string, any> => JSON.parse(readFileSync(join(root, 'account.json'), 'utf8'))

/** The operator comes back to the window `seconds` later, and its /me is answered. */
async function refocus(seconds: number): Promise<void> {
  now += seconds * 1000
  const asked = gw.meRead
  for (const listener of hoisted.focus) listener()
  await waitLong(() => expect(gw.meRead).toBe(asked + 1))
  // And whatever that /me set off has finished.
  await new Promise((resolve) => setTimeout(resolve, 20))
}

/** A signed-in account as 1.0.7 writes it. */
const accountFile = (over: Partial<AccountState> = {}) => ({
  version: 1 as const,
  account: {
    signedIn: true,
    email: 'media@church.test',
    plan: 'free',
    active: true,
    usage: emptyUsage(),
    ...over
  } as Record<string, unknown>,
  unreported: { credits: 0, minutes: 0 }
})

describe('reading the list', () => {
  it('reads it at launch and keeps it beside an account 1.0.7 reads unchanged', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    await start(accountFile())
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))
    await waitLong(() => expect(onDisk().plans?.catalog?.version).toBe('v1'))

    const file = onDisk()
    expect(file.version).toBe(1)
    expect(Object.keys(file.account).sort()).toEqual(
      expect.arrayContaining(['active', 'email', 'plan', 'signedIn', 'usage'])
    )
    expect(file.account).not.toHaveProperty('catalog')
    expect(file.account).not.toHaveProperty('planDetail')
    expect(file.plans.catalog.plans.map((p: WirePlan) => p.id)).toEqual(['free', 'pro', 'scale'])
    // The launch's own read answers the launch's /me: one request, not two.
    expect(gw.plansRead).toBe(1)
  })

  it('leaves the bundled table alone when an older server answers a 404 page, and asks again only at a refresh', async () => {
    await start(accountFile())
    await waitLong(async () => expect((await state()).syncedAt).toBeTruthy())
    await waitLong(() => expect(gw.plansRead).toBe(1))
    expect((await state()).catalog).toBeUndefined()
    expect(events.some((e) => e.catalog)).toBe(false)
    // Expected of an older server, so nothing to warn about.
    expect(hoisted.warn).toEqual([])

    for (let i = 0; i < 3; i++) await refocus(61)
    expect(gw.plansRead).toBe(1)

    await call('account:refresh')
    expect(gw.plansRead).toBe(2)
    expect((await state()).catalog).toBeUndefined()
  })

  it('keeps the list in use when the answer is not one', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    await start(accountFile())
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))

    gw.plans = { version: 'v2', plans: seeded().filter((p) => p.id !== 'free') }
    await call('account:refresh')
    expect((await state()).catalog?.version).toBe('v1')
    expect(hoisted.warn.some((m) => m.includes('plan list'))).toBe(true)
  })

  it('holds a refresh no more than 5 s when the list stalls, and keeps the list in use', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    await start(accountFile())
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))

    gw.stall = true
    // Only the timers: Date.now is the test's clock already, and the fetches are real promises.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let settled = false
    const refreshed = call('account:refresh').then(() => void (settled = true))
    await vi.advanceTimersByTimeAsync(4_900)
    expect(settled, 'still waiting on the list').toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await waitLong(() => expect(settled).toBe(true))
    await refreshed

    expect(gw.plansRead).toBe(2)
    expect((await state()).catalog?.version).toBe('v1')
    expect(hoisted.warn.some((m) => m.includes('plan list'))).toBe(true)
  })
})

describe('a /me that names another list', () => {
  it('reads the list again, and not again once it has it', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    await start(accountFile())
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))
    expect(gw.plansRead).toBe(1)

    // Standard switched back on.
    gw.plans = { version: 'v2', plans: seeded() }
    await refocus(61)
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v2'))
    expect(gw.plansRead).toBe(2)
    expect((await state()).catalog?.plans.map((p) => p.id)).toEqual(['free', 'standard', 'pro', 'scale'])

    await refocus(61)
    expect(gw.plansRead).toBe(2)
  })

  it('asks at most once a minute while the list served lags behind the version /me names', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    gw.catalogVersion = 'v2'
    await start(accountFile())
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))
    expect(gw.plansRead).toBe(1)

    await refocus(21)
    expect(gw.plansRead, 'a read within a minute of the last').toBe(1)
    await refocus(40)
    await waitLong(() => expect(gw.plansRead).toBe(2))
    await refocus(21)
    await refocus(21)
    expect(gw.plansRead).toBe(2)
    await refocus(21)
    await waitLong(() => expect(gw.plansRead).toBe(3))
  })
})

describe('the file on disk', () => {
  it('is whole, and the last of them, when saves come faster than the disk takes them', async () => {
    /*
     * A launch hears of the account and of the plans together, and each saved
     * at once, through the same temp file: account.json was left with the end
     * of the longer after the shorter, and the next launch opened signed out.
     */
    await start(accountFile())
    await waitLong(async () => expect((await state()).syncedAt).toBeTruthy())
    for (let i = 1; i <= 40; i += 1) services.account!.syncCredits(i % 2 ? i : i * 1_000_000)
    await mod!.dispose!()
    expect(hoisted.warn.filter((line) => line.includes('could not persist'))).toEqual([])
    expect(onDisk().account).toMatchObject({ signedIn: true, usage: { credits: 40_000_000 } })
  })
})

describe('the church’s own tier', () => {
  it('is taken from /me for the plan it names, and kept on disk', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    gw.plan = 'standard'
    gw.planDetail = standardOff()
    await start(accountFile({ plan: 'standard' }))
    await waitLong(async () => expect((await state()).planDetail?.id).toBe('standard'))

    const held = await state()
    expect(held.planDetail).toMatchObject({ active: false, available: false })
    expect(held.planDetail?.features).toEqual(PLANS.standard.features)
    await waitLong(() => expect(onDisk().plans?.detail?.id).toBe('standard'))
  })

  it('is not taken from a detail for another plan', async () => {
    gw.plan = 'pro'
    gw.planDetail = standardOff()
    await start(accountFile())
    await waitLong(async () => expect((await state()).plan).toBe('pro'))
    expect((await state()).planDetail).toBeUndefined()
  })

  it('goes at sign-out, and the list stays', async () => {
    gw.plans = { version: 'v1', plans: noStandard() }
    gw.plan = 'standard'
    gw.planDetail = standardOff()
    await start(accountFile({ plan: 'standard' }))
    await waitLong(async () => expect((await state()).planDetail?.id).toBe('standard'))
    await waitLong(async () => expect((await state()).catalog?.version).toBe('v1'))

    const out = await call<AccountState>('account:signOut')
    expect(out.signedIn).toBe(false)
    expect(out.planDetail).toBeUndefined()
    expect(out.catalog?.version).toBe('v1')
    await waitLong(() => expect(onDisk().plans).toMatchObject({ detail: null, catalog: { version: 'v1' } }))
  })
})

describe('the copy on disk', () => {
  const kept = {
    detail: standardOff(),
    catalog: { version: 'disk', fetchedAt: '2026-10-01T00:00:00.000Z', plans: noStandard() }
  }

  it('is read back through the parser, and nothing in `account` stands in for it', async () => {
    const file = accountFile({ plan: 'standard' })
    const forged = { ...file.account, catalog: { version: 'forged', plans: 'none' }, planDetail: { id: 'standard' } }
    // No sign-in token, so nothing is asked of the gateway that could replace what is read.
    await start({ ...file, account: forged, plans: kept }, false)
    const held = await state()
    expect(held.catalog?.version).toBe('disk')
    expect(held.catalog?.fetchedAt).toBe('2026-10-01T00:00:00.000Z')
    expect(held.catalog?.plans.map((p) => p.id)).toEqual(['free', 'pro', 'scale'])
    expect(held.planDetail).toMatchObject({ id: 'standard', active: false })
  })

  it('is dropped when it does not read, and the bundled table stands', async () => {
    const broken = { detail: { id: 'standard' }, catalog: { ...kept.catalog, plans: noStandard().slice(1) } }
    await start({ ...accountFile({ plan: 'standard' }), plans: broken }, false)
    const held = await state()
    expect(held.catalog).toBeUndefined()
    expect(held.planDetail).toBeUndefined()
  })

  it('reads 1.0.7’s file, which has none', async () => {
    await start(accountFile({ plan: 'pro' }), false)
    const held = await state()
    expect(held).toMatchObject({ signedIn: true, plan: 'pro' })
    expect(held.catalog).toBeUndefined()
    expect(held.planDetail).toBeUndefined()
  })
})
