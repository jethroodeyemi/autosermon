/**
 * The plan catalogue as the site reads it, with the database stood in.
 *
 * The owner edits PlanTier by hand and the database can be down, so what is
 * under test is how the reader behaves when the table is not what it should
 * be: a cache that does not hammer it, a fresh read where money is involved,
 * and a fallback that never drops a paying church to Free or loses the Free
 * tier itself. Each test loads lib/plan-catalog.ts afresh, so no cache or
 * last good read leaks from one to the next.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_SEED, type PlanTierRow } from '@/lib/plan-seed'

const db = vi.hoisted(() => ({ findMany: vi.fn() }))

vi.mock('@/lib/db', () => ({ prisma: { planTier: { findMany: db.findMany } } }))

type Catalogue = typeof import('@/lib/plan-catalog')

const load = async (): Promise<Catalogue> => {
  vi.resetModules()
  return import('@/lib/plan-catalog')
}

/** Today's rows, with any changes the test makes to them. */
const rows = (changes: Record<string, Partial<PlanTierRow> | null> = {}): Array<Record<string, unknown>> =>
  PLAN_SEED.filter((t) => changes[t.id] !== null).map((t) => ({
    ...t,
    ...changes[t.id],
    createdAt: new Date(),
    updatedAt: new Date()
  }))

let warn: ReturnType<typeof vi.spyOn>
let error: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  db.findMany.mockReset()
  db.findMany.mockResolvedValue(rows())
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-18T12:00:00Z'))
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('reading', () => {
  it('reuses a read for 30 seconds, then reads again', async () => {
    const { planCatalog, PLAN_CACHE_MS } = await load()
    expect(PLAN_CACHE_MS).toBe(30_000)
    await planCatalog()
    vi.setSystemTime(new Date('2026-10-18T12:00:29Z'))
    await planCatalog()
    expect(db.findMany).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date('2026-10-18T12:00:31Z'))
    await planCatalog()
    expect(db.findMany).toHaveBeenCalledTimes(2)
  })

  it('reads fresh when asked, as checkout does', async () => {
    const { planCatalog } = await load()
    await planCatalog()
    db.findMany.mockResolvedValue(rows({ standard: { active: false } }))
    expect((await planCatalog()).offered().map((p) => p.id)).toContain('standard')
    expect((await planCatalog({ fresh: true })).offered().map((p) => p.id)).not.toContain('standard')
  })

  it('forgets the cached read when told to', async () => {
    const { planCatalog, invalidatePlanCatalog } = await load()
    await planCatalog()
    invalidatePlanCatalog()
    await planCatalog()
    expect(db.findMany).toHaveBeenCalledTimes(2)
  })

  it('shares one read between callers that arrive together', async () => {
    const { planCatalog } = await load()
    const [a, b, c] = await Promise.all([planCatalog(), planCatalog(), planCatalog({ fresh: true })])
    expect(db.findMany).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    expect(b).toBe(c)
  })

  it('asks for the ladder in order', async () => {
    const { planCatalog } = await load()
    await planCatalog()
    expect(db.findMany).toHaveBeenCalledWith({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
  })
})

describe('when the database cannot be read', () => {
  it('shows the built-in tiers before the table exists, and says so once', async () => {
    const { planCatalog, invalidatePlanCatalog } = await load()
    db.findMany.mockRejectedValue(Object.assign(new Error('The table `public.PlanTier` does not exist'), { code: 'P2021' }))
    const catalog = await planCatalog()
    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'standard', 'pro', 'scale'])
    expect(catalog.byId('pro')!.limits.aiCredits).toBe(40_000)
    invalidatePlanCatalog()
    await planCatalog()
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0][0])).toMatch(/does not exist yet/)
  })

  it('offers the built-in tiers from a table that was made but never seeded', async () => {
    // What `prisma db push` alone leaves: the table, no rows, no CHECKs.
    const { planCatalog, invalidatePlanCatalog } = await load()
    db.findMany.mockResolvedValue([])
    const catalog = await planCatalog()
    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'standard', 'pro', 'scale'])
    expect(catalog.all.some((p) => p.standIn)).toBe(false)
    invalidatePlanCatalog()
    await planCatalog()
    expect(error.mock.calls.filter((c) => /is empty/.test(String(c[0])))).toHaveLength(1)
  })

  it('keeps the last tiers it read, not the built-in ones', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue(rows({ standard: { name: 'Church', aiCredits: 20_000 } }))
    await planCatalog()
    db.findMany.mockRejectedValue(new Error('connection refused'))
    const catalog = await planCatalog({ fresh: true })
    expect(catalog.byId('standard')!.name).toBe('Church')
    expect(catalog.byId('standard')!.limits.aiCredits).toBe(20_000)
  })

  it('tries again once the cached fallback expires, and says when it recovers', async () => {
    const { planCatalog } = await load()
    db.findMany.mockRejectedValueOnce(new Error('connection refused'))
    await planCatalog()
    vi.setSystemTime(new Date('2026-10-18T12:00:31Z'))
    await planCatalog()
    expect(db.findMany).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls.map((c) => String(c[0]))).toContain('plans: the plan tiers can be read again')
  })
})

describe('when a row is wrong', () => {
  it('stops offering it, keeps its subscribers on the last good definition, and logs it once', async () => {
    const { planCatalog, planForSubscription } = await load()
    await planCatalog()
    db.findMany.mockResolvedValue(rows({ standard: { priceMonthly: 0 } }))
    const catalog = await planCatalog({ fresh: true })
    await planCatalog({ fresh: true })

    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'pro', 'scale'])
    expect(catalog.byId('standard')).toMatchObject({ standIn: true, price: { monthly: 1400 } })
    expect(catalog.checkoutable('standard', 'monthly')).toMatchObject({ ok: false, problem: 'unavailable' })
    const notes = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"standard"'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatch(/no monthly price/)

    const { plan, active } = await planForSubscription({ plan: 'STANDARD', status: 'ACTIVE' })
    expect(active).toBe(true)
    expect(plan.id).toBe('standard')
    expect(plan.limits.devices).toBe(2)
  })

  it('falls back to the built-in definition when there is no earlier read', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue(rows({ pro: { creditPeriod: 'FORTNIGHT' as never } }))
    const catalog = await planCatalog()
    expect(catalog.byId('pro')).toMatchObject({ standIn: true, limits: { aiCredits: 40_000, creditPeriod: 'month' } })
    expect(catalog.sellable().map((p) => p.id)).toEqual(['free', 'standard'])
  })

  it('keeps a deleted tier for the churches still paying for it', async () => {
    const { planCatalog, planForSubscription } = await load()
    db.findMany.mockResolvedValue(rows({ pro: null }))
    const catalog = await planCatalog()
    expect(catalog.offered().map((p) => p.id)).not.toContain('pro')
    expect((await planForSubscription({ plan: 'PRO', status: 'ACTIVE' })).plan.limits.devices).toBe(3)
  })

  it('always has Free, offered, even when its row is missing or broken', async () => {
    const { planCatalog, invalidatePlanCatalog } = await load()
    db.findMany.mockResolvedValue(rows({ free: null }))
    let catalog = await planCatalog()
    expect(catalog.free).toMatchObject({ id: 'free', active: true })
    expect(catalog.free.standIn).toBeUndefined()
    expect(catalog.offered()[0].id).toBe('free')

    invalidatePlanCatalog()
    db.findMany.mockResolvedValue(rows({ free: { active: false } }))
    catalog = await planCatalog()
    expect(catalog.offered()[0]).toMatchObject({ id: 'free', active: true })
  })

  it('leaves out an unknown feature and a malformed bullet, and still offers the tier', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue(
      rows({ pro: { features: ['webOutput', 'teleport'], bullets: [{ text: 'Fine' }, { words: 'x' }] as never } })
    )
    const pro = (await planCatalog()).offered().find((p) => p.id === 'pro')!
    expect(pro.features).toEqual(['webOutput'])
    expect(pro.bullets).toEqual(['Fine'])
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(
      expect.arrayContaining([expect.stringMatching(/unknown feature "teleport"/), expect.stringMatching(/1 bullet/)])
    )
  })
})

describe('a tier switched off', () => {
  it('is still found for its subscribers, and offered nowhere', async () => {
    const { planCatalog, planForSubscription } = await load()
    db.findMany.mockResolvedValue(rows({ standard: { active: false } }))
    const catalog = await planCatalog()

    expect(catalog.byId('standard')).toMatchObject({ id: 'standard', active: false })
    expect(catalog.byId('standard')!.standIn).toBeUndefined()
    expect(catalog.byLookupKey('autosermon_standard_yearly')?.id).toBe('standard')
    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'pro', 'scale'])
    expect(catalog.sellable().map((p) => p.id)).toEqual(['free', 'pro'])
    expect(catalog.nextUp('free')?.id).toBe('pro')
    expect(catalog.lowestWith('webOutput')?.id).toBe('pro')
    expect(catalog.checkoutable('standard', 'monthly')).toMatchObject({ ok: false, problem: 'not-offered' })

    const sub = await planForSubscription({ plan: 'STANDARD', status: 'ACTIVE' })
    expect(sub).toMatchObject({ active: true, billed: { id: 'standard' }, plan: { id: 'standard' } })
    expect(sub.plan.limits).toEqual({ devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 1800, minutePeriod: 'month' })
  })

  it('changes the catalogue version, and switching it back restores it', async () => {
    const { planCatalog } = await load()
    const before = (await planCatalog()).version
    expect(before).toMatch(/^[0-9a-f]{8}$/)
    db.findMany.mockResolvedValue(rows({ scale: { active: false } }))
    const off = (await planCatalog({ fresh: true })).version
    db.findMany.mockResolvedValue(rows())
    const on = (await planCatalog({ fresh: true })).version
    expect(off).not.toBe(before)
    expect(on).toBe(before)
  })
})

describe('a tier a subscription cannot record', () => {
  /** A new tier the owner adds by hand, as a database without the CHECK constraints would take it. */
  const church = (changes: Partial<PlanTierRow> = {}): Record<string, unknown> => ({
    ...PLAN_SEED.find((t) => t.id === 'standard')!,
    id: 'church',
    name: 'Church',
    sortOrder: 1,
    featured: false,
    stripeLookupMonthly: 'autosermon_church_monthly',
    stripeLookupYearly: 'autosermon_church_yearly',
    features: ['recapSlides'],
    ...changes,
    createdAt: new Date(),
    updatedAt: new Date()
  })

  it('is never offered for sale, and says how to list it', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue([...rows(), church()])
    const catalog = await planCatalog()

    expect(catalog.byId('church')).toBeUndefined()
    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'standard', 'pro', 'scale'])
    expect(catalog.nextUp('free')?.id).toBe('standard')
    expect(catalog.lowestWith('recapSlides')?.id).toBe('pro')
    expect(catalog.checkoutable('church', 'monthly')).toMatchObject({ ok: false, problem: 'not-for-sale' })
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(
      expect.arrayContaining([expect.stringMatching(/tier "church" is not offered: .*set quoted to true/)])
    )
  })

  it('is listed when quoted, and never sold or named as an upgrade', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue([
      ...rows(),
      church({ quoted: true, priceMonthly: 0, priceYearly: null, stripeLookupMonthly: null, stripeLookupYearly: null })
    ])
    const catalog = await planCatalog()

    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'church', 'standard', 'pro', 'scale'])
    expect(catalog.sellable().map((p) => p.id)).toEqual(['free', 'standard', 'pro'])
    expect(catalog.nextUp('free')?.id).toBe('standard')
    expect(catalog.lowestWith('recapSlides')?.id).toBe('pro')
    expect(catalog.checkoutable('church', 'monthly')).toMatchObject({ ok: false, problem: 'not-for-sale' })
  })

  it('takes Scale off the page when it is unquoted, rather than selling it', async () => {
    const { planCatalog } = await load()
    db.findMany.mockResolvedValue(
      rows({ scale: { quoted: false, priceMonthly: 9000, stripeLookupMonthly: 'autosermon_scale_monthly' } })
    )
    const catalog = await planCatalog()
    expect(catalog.offered().map((p) => p.id)).toEqual(['free', 'standard', 'pro'])
    expect(catalog.checkoutable('scale', 'monthly')).toMatchObject({ ok: false, problem: 'not-for-sale' })
  })
})

describe('a subscription', () => {
  it('that is not paid up keeps its tier for display and Free’s limits', async () => {
    const { planForSubscription } = await load()
    const sub = await planForSubscription({ plan: 'PRO', status: 'PAST_DUE' })
    expect(sub.active).toBe(false)
    expect(sub.billed.id).toBe('pro')
    expect(sub.plan.id).toBe('free')
  })

  it('that does not exist is Free', async () => {
    const { planForSubscription } = await load()
    const sub = await planForSubscription(null)
    expect(sub).toMatchObject({ active: true, billed: { id: 'free' }, plan: { id: 'free' } })
  })
})
