/**
 * Reading the gateway's plan table (src/shared/plan-catalog.ts).
 *
 * What arrives decides what the app offers and unlocks, and not everything
 * that answers is the gateway. These hold the parser to the wire shape the
 * site sends (web/src/lib/plans.ts, PublicPlan) and to the one rule that
 * makes refusing safe: a refused answer leaves the app on the table it had.
 */
import { describe, expect, it } from 'vitest'
import { PLANS, PLAN_IDS } from '@shared/entitlements'
import { parsePlan, parsePlanCatalog, storedCatalog, wirePlan, type WirePlan } from '@shared/plan-catalog'

const AT = '2026-10-18T12:00:00.000Z'

/** The /api/v1/plans answer with the seeded rows, written out as the site sends it. */
const seeded = (): { ok: true; version: string; plans: WirePlan[] } => ({
  ok: true,
  version: '16f9233d',
  plans: [
    {
      id: 'free',
      name: 'Free',
      blurb: 'Everything that runs on your own computer. No account needed.',
      order: 0,
      active: true,
      quoted: false,
      featured: false,
      price: { currency: 'usd', monthly: 0, yearly: null },
      limits: { devices: 1, aiCredits: 200, creditPeriod: 'week', cloudMinutes: 120, minutePeriod: 'lifetime' },
      features: ['cloudTranscription'],
      bullets: ['Live transcription, offline', 'Verses on screen as they are read']
    },
    {
      id: 'standard',
      name: 'Standard',
      blurb: 'Adds the browser display and ProPresenter output.',
      order: 1,
      active: true,
      quoted: false,
      featured: true,
      price: { currency: 'usd', monthly: 1400, yearly: 15_600 },
      limits: { devices: 2, aiCredits: 15_000, creditPeriod: 'month', cloudMinutes: 1800, minutePeriod: 'month' },
      features: ['cloudTranscription', 'proPresenter', 'webOutput'],
      bullets: ['Everything in Free', 'Two signed-in devices']
    },
    {
      id: 'pro',
      name: 'Pro',
      blurb: 'Adds 4K slide images and the service summary export.',
      order: 2,
      active: true,
      quoted: false,
      featured: false,
      price: { currency: 'usd', monthly: 3000, yearly: 32_400 },
      limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 3600, minutePeriod: 'month' },
      features: ['cloudTranscription', 'proPresenter', 'webOutput', 'aiImagesHd', 'recapSlides', 'advancedExport'],
      bullets: ['Everything in Standard']
    },
    {
      id: 'scale',
      name: 'Scale',
      blurb: 'For more than three signed-in devices. Priced with you.',
      order: 3,
      active: true,
      quoted: true,
      featured: false,
      price: { currency: 'usd', monthly: 0, yearly: null },
      limits: { devices: 3, aiCredits: 40_000, creditPeriod: 'month', cloudMinutes: 3600, minutePeriod: 'month' },
      features: ['cloudTranscription', 'proPresenter', 'webOutput', 'aiImagesHd', 'recapSlides', 'advancedExport'],
      bullets: ['Everything in Pro', 'More than three signed-in devices', 'Custom allowances', 'Priority support']
    }
  ]
})

const standard = (): WirePlan => seeded().plans[1]

/** The seeded answer with one tier changed. */
const withTier = (id: string, change: (tier: Record<string, unknown>) => void): ReturnType<typeof seeded> => {
  const body = seeded()
  change(body.plans.find((p) => p.id === id) as unknown as Record<string, unknown>)
  return body
}

const ids = (body: unknown): string[] | null => parsePlanCatalog(body, AT)?.plans.map((p) => p.id) ?? null

describe('the seeded table', () => {
  it('reads exactly as the bundled one, so nothing changes until the owner edits a row', () => {
    const catalog = parsePlanCatalog(seeded(), AT)
    expect(catalog).not.toBeNull()
    expect(catalog!.version).toBe('16f9233d')
    expect(catalog!.fetchedAt).toBe(AT)
    expect(catalog!.plans).toEqual(PLAN_IDS.map((id) => PLANS[id]))
  })

  it('reads the body as text too', () => {
    expect(ids(JSON.stringify(seeded()))).toEqual(['free', 'standard', 'pro', 'scale'])
  })

  it('works out what is on sale and the price in dollars from the wire fields', () => {
    const [free, std, pro, scale] = parsePlanCatalog(seeded(), AT)!.plans
    expect([free, std, pro, scale].map((p) => p.available)).toEqual([true, true, true, false])
    expect(std.price).toBe(14)
    expect(std.cents).toEqual({ currency: 'usd', monthly: 1400, yearly: 15_600 })
    expect(scale.quoted).toBe(true)
  })
})

describe('answers that are not the plan table', () => {
  it.each([
    ['an older server’s 404 page', '<!DOCTYPE html><html><head><title>404: This page could not be found.</title></head></html>'],
    ['HTML after whitespace', '\n  <html><body>Internal Server Error</body></html>'],
    ['text that is not JSON', 'Internal Server Error'],
    ['an empty body', ''],
    ['the gateway’s refusal', { ok: false, error: 'Something went wrong.' }],
    ['null', null],
    ['a number', 404],
    ['a bare list of tiers', seeded().plans],
    ['no version', { ok: true, plans: seeded().plans }],
    ['an empty version', { ok: true, version: '', plans: seeded().plans }],
    ['a version as long as a page', { ok: true, version: 'f'.repeat(65), plans: seeded().plans }],
    ['plans that are not a list', { ok: true, version: 'abc', plans: { free: {} } }]
  ])('refuses %s', (_name, body) => {
    expect(parsePlanCatalog(body, AT)).toBeNull()
  })

  it('refuses a list without Free, which every account falls back to', () => {
    const body = seeded()
    body.plans = body.plans.filter((p) => p.id !== 'free')
    expect(parsePlanCatalog(body, AT)).toBeNull()
  })

  it('refuses a list whose Free cannot be chosen', () => {
    expect(parsePlanCatalog(withTier('free', (t) => (t.quoted = true)), AT)).toBeNull()
    expect(parsePlanCatalog(withTier('free', (t) => (t.active = false)), AT)).toBeNull()
    expect(parsePlanCatalog(withTier('free', (t) => (t.price = 'free')), AT)).toBeNull()
  })
})

describe('one tier that does not read', () => {
  const broken: Array<[string, (tier: Record<string, unknown>) => void]> = [
    ['an id with capitals', (t) => (t.id = 'Standard')],
    ['an id with a space', (t) => (t.id = 'gold plan')],
    ['an id past 32 characters', (t) => (t.id = `s${'x'.repeat(32)}`)],
    ['no name', (t) => (t.name = '  ')],
    ['a name past 60 characters', (t) => (t.name = 'S'.repeat(61))],
    ['a blurb past 500 characters', (t) => (t.blurb = 'b'.repeat(501))],
    ['no blurb', (t) => delete t.blurb],
    ['an order with a fraction', (t) => (t.order = 1.5)],
    ['an order that is not a number', (t) => (t.order = '1')],
    ['active as a string', (t) => (t.active = 'true')],
    ['no quoted flag', (t) => delete t.quoted],
    ['no badge flag', (t) => delete t.featured],
    ['no price', (t) => delete t.price],
    ['a negative price', (t) => ((t.price as Record<string, unknown>).monthly = -1400)],
    ['a price with a fraction of a cent', (t) => ((t.price as Record<string, unknown>).monthly = 1400.5)],
    ['a price that is not finite', (t) => ((t.price as Record<string, unknown>).monthly = Infinity)],
    ['a yearly price left out', (t) => delete (t.price as Record<string, unknown>).yearly],
    ['a yearly price as text', (t) => ((t.price as Record<string, unknown>).yearly = '156')],
    ['an upper-case currency', (t) => ((t.price as Record<string, unknown>).currency = 'USD')],
    ['no limits', (t) => delete t.limits],
    ['a negative device cap', (t) => ((t.limits as Record<string, unknown>).devices = -1)],
    ['credits that are not finite', (t) => ((t.limits as Record<string, unknown>).aiCredits = Number.POSITIVE_INFINITY)],
    ['minutes that are NaN', (t) => ((t.limits as Record<string, unknown>).cloudMinutes = Number.NaN)],
    ['a period the app does not know', (t) => ((t.limits as Record<string, unknown>).creditPeriod = 'year')],
    ['features that are not a list', (t) => (t.features = 'webOutput')],
    ['bullets that are not a list', (t) => (t.bullets = 'Everything in Free')],
    ['a bullet that is not text', (t) => (t.bullets = ['Everything in Free', 2])]
  ]

  it.each(broken)('with %s is left out, and the rest of the list stands', (_name, change) => {
    expect(ids(withTier('standard', change))).toEqual(['free', 'pro', 'scale'])
  })

  it.each(broken)('with %s is refused on its own, as a planDetail', (_name, change) => {
    const tier = standard() as unknown as Record<string, unknown>
    change(tier)
    expect(parsePlan(tier)).toBeNull()
  })

  it('reads every field of a sound one', () => {
    expect(parsePlan(standard())).toEqual(PLANS.standard)
    expect(parsePlan(null)).toBeNull()
    expect(parsePlan([standard()])).toBeNull()
  })
})

describe('what a tier may carry', () => {
  it('drops feature ids this build does not know, and repeats, and keeps the tier', () => {
    const body = withTier('pro', (t) => (t.features = ['webOutput', 'holograms', 'webOutput', 7, 'recapSlides']))
    expect(parsePlanCatalog(body, AT)!.plans.find((p) => p.id === 'pro')!.features).toEqual(['webOutput', 'recapSlides'])
  })

  it('reads bullets of any length, since the gateway marks its longest past its own limit', () => {
    // A Cloud bullet at the gateway's 300 characters, with its marker added after that check.
    const long = `${'x'.repeat(300)} (coming soon)`
    expect(ids(withTier('free', (t) => (t.bullets = [long])))).toEqual(['free', 'standard', 'pro', 'scale'])
    expect(parsePlan({ ...standard(), active: false, bullets: [long] })).toMatchObject({ id: 'standard', active: false })
    const many = Array.from({ length: 41 }, (_, i) => `Bullet ${i}`)
    expect(parsePlan({ ...standard(), bullets: many })).toEqual(PLANS.standard)
  })

  it('trims the name and blurb', () => {
    const plan = parsePlan({ ...standard(), name: '  Standard ', blurb: ' Adds the browser display. ' })
    expect(plan).toMatchObject({ name: 'Standard', blurb: 'Adds the browser display.' })
  })

  it('reads a price with cents, and a tier that bills monthly only', () => {
    const plan = parsePlan({ ...standard(), price: { currency: 'usd', monthly: 1450, yearly: null } })
    expect(plan!.price).toBe(14.5)
    expect(plan!.cents).toEqual({ currency: 'usd', monthly: 1450, yearly: null })
  })

  it('reads a switched-off tier, for the church still on it, as not on sale', () => {
    const plan = parsePlan({ ...standard(), active: false })
    expect(plan).toMatchObject({ id: 'standard', active: false, quoted: false, available: false })
    expect(plan!.features).toEqual(['cloudTranscription', 'proPresenter', 'webOutput'])
  })

  it('reads a quoted tier with an id of its own, never as on sale', () => {
    const body = seeded()
    body.plans.push({ ...body.plans[3], id: 'multi-site', name: 'Multi-site', order: 4 })
    const plan = parsePlanCatalog(body, AT)!.plans.find((p) => p.id === 'multi-site')
    expect(plan).toMatchObject({ quoted: true, available: false, order: 4 })
  })
})

describe('the list as a whole', () => {
  it('leaves out a tier marked switched off, since the list only holds tiers on offer', () => {
    expect(ids(withTier('standard', (t) => (t.active = false)))).toEqual(['free', 'pro', 'scale'])
  })

  it('keeps the first of two tiers with one id', () => {
    const body = seeded()
    body.plans.splice(2, 0, { ...body.plans[1], name: 'Standard again' })
    const catalog = parsePlanCatalog(body, AT)!
    expect(catalog.plans.map((p) => p.id)).toEqual(['free', 'standard', 'pro', 'scale'])
    expect(catalog.plans[1].name).toBe('Standard')
  })

  it('puts the tiers in the gateway’s order: by order, then by id', () => {
    const body = seeded()
    body.plans.reverse()
    body.plans.push({ ...body.plans[0], id: 'basic', quoted: false, order: 1 })
    expect(ids(body)).toEqual(['free', 'basic', 'standard', 'pro', 'scale'])
  })

  it('reads no more than twenty tiers', () => {
    const body = seeded()
    for (let i = 0; i < 30; i++) body.plans.push({ ...body.plans[3], id: `extra-${i}`, order: 10 + i })
    const catalog = parsePlanCatalog(body, AT)!
    expect(catalog.plans).toHaveLength(20)
    expect(catalog.plans.map((p) => p.id).slice(0, 4)).toEqual(['free', 'standard', 'pro', 'scale'])
  })
})

describe('the copy account.json keeps', () => {
  it('reads back to the same list', () => {
    const catalog = parsePlanCatalog(seeded(), AT)!
    const kept = JSON.parse(JSON.stringify(storedCatalog(catalog)))
    expect(parsePlanCatalog(kept, kept.fetchedAt)).toEqual(catalog)
  })

  it('reads back to the same tier, a switched-off one included', () => {
    for (const plan of [...PLAN_IDS.map((id) => PLANS[id]), parsePlan({ ...standard(), active: false })!]) {
      expect(parsePlan(JSON.parse(JSON.stringify(wirePlan(plan))))).toEqual(plan)
    }
  })
})
