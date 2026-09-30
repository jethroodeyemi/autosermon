import { describe, expect, it } from 'vitest'
import {
  CLOUD_INACTIVE,
  CLOUD_SIGN_IN,
  FEATURE_LABELS,
  PLANS,
  atDeviceLimit,
  cloudAiGate,
  effectivePlan,
  emptyUsage,
  gate,
  lowestPlanWith,
  planIncludes,
  remaining,
  signedOutAccount,
  usedFraction,
  windowElapsed,
  windowStart,
  yearlyMonthly,
  type AccountState,
  type PlanId
} from '@shared/entitlements'

const account = (over: Partial<AccountState> = {}): AccountState => ({
  signedIn: true,
  email: 'media@church.org',
  plan: 'standard',
  active: true,
  usage: emptyUsage(),
  ...over
})

describe('plan catalogue', () => {
  it('matches the published prices', () => {
    expect(PLANS.free.price).toBe(0)
    expect(PLANS.standard.price).toBe(14)
    expect(PLANS.pro.price).toBe(30)
    // Scale carries no price: anything past Pro is a conversation.
    expect(PLANS.scale.price).toBe(0)
  })

  it('discounts yearly billing by 10%', () => {
    expect(yearlyMonthly(PLANS.standard)).toBe(13)
    expect(yearlyMonthly(PLANS.pro)).toBe(27)
  })

  it('keeps Scale off the sellable list', () => {
    expect(PLANS.scale.available).toBe(false)
    expect(lowestPlanWith('recapSlides')?.id).toBe('pro')
  })

  it('publishes the device ladder from the pricing page', () => {
    expect(PLANS.free.limits.devices).toBe(1)
    expect(PLANS.standard.limits.devices).toBe(2)
    expect(PLANS.pro.limits.devices).toBe(3)
    // Scale matches Pro until an agreement says otherwise, so a mis-set plan
    // can never grant more than the tier above it.
    expect(PLANS.scale.limits.devices).toBe(PLANS.pro.limits.devices)
  })

  it('gives Free a lifetime minute allowance and paid plans a monthly one', () => {
    expect(PLANS.free.limits.cloudMinutes).toBe(120)
    expect(PLANS.free.limits.minutePeriod).toBe('lifetime')
    expect(PLANS.free.limits.creditPeriod).toBe('week')
    expect(PLANS.standard.limits.cloudMinutes).toBe(1800)
    expect(PLANS.standard.limits.minutePeriod).toBe('month')
  })

  it('nests each tier inside the next', () => {
    for (const f of PLANS.standard.features) expect(planIncludes('pro', f)).toBe(true)
  })
})

describe('effective plan', () => {
  it('falls back to Free when signed out', () => {
    expect(effectivePlan(signedOutAccount()).id).toBe('free')
  })

  it('falls back to Free when a subscription lapses, without losing the account', () => {
    const lapsed = account({ plan: 'pro', active: false })
    expect(effectivePlan(lapsed).id).toBe('free')
    expect(lapsed.signedIn).toBe(true)
  })

  it('honours the paid plan while active', () => {
    expect(effectivePlan(account({ plan: 'pro' })).id).toBe('pro')
  })
})

describe('feature gates', () => {
  it('asks a signed-out user to sign in, naming the plan they need', () => {
    const g = gate(signedOutAccount(), 'proPresenter')
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe('signin')
    expect(g.needs?.id).toBe('standard')
    expect(g.message).toContain('Standard')
  })

  it('asks a Free user to upgrade', () => {
    const g = gate(account({ plan: 'free' }), 'webOutput')
    expect(g.reason).toBe('upgrade')
    expect(g.needs?.id).toBe('standard')
  })

  it('allows a feature the plan includes', () => {
    expect(gate(account(), 'proPresenter').allowed).toBe(true)
  })

  it('still gates a Pro-only feature on Standard', () => {
    const g = gate(account({ plan: 'standard' }), 'recapSlides')
    expect(g.reason).toBe('upgrade')
    expect(g.needs?.id).toBe('pro')
  })

  it('lets Free use its lifetime cloud minutes', () => {
    expect(gate(account({ plan: 'free' }), 'cloudTranscription', 'minutes').allowed).toBe(true)
  })
})

describe('metered gates', () => {
  it('refuses on quota, not on tier, when a paid plan is spent', () => {
    const spent = account({ plan: 'pro', usage: { ...emptyUsage(), credits: 40_000 } })
    const g = cloudAiGate(spent)
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe('quota')
    expect(g.message).toContain('AI credit')
  })

  it('points a spent plan at the next tier up', () => {
    const spent = account({ plan: 'standard', usage: { ...emptyUsage(), minutes: 1800 } })
    expect(gate(spent, 'cloudTranscription', 'minutes').needs?.id).toBe('pro')
  })

  it('does not offer Scale as an upgrade, since it is not sellable', () => {
    const spent = account({ plan: 'pro', usage: { ...emptyUsage(), minutes: 3600 } })
    expect(gate(spent, 'cloudTranscription', 'minutes').needs).toBeNull()
  })

  it('ignores quota when the action is not metered', () => {
    const spent = account({ plan: 'pro', usage: { ...emptyUsage(), credits: 99_999 } })
    expect(gate(spent, 'proPresenter').allowed).toBe(true)
  })

  it('never reports negative remaining', () => {
    const over = account({ plan: 'free', usage: { ...emptyUsage(), credits: 5_000 } })
    expect(remaining(over, 'credits')).toBe(0)
    expect(usedFraction(over, 'credits')).toBe(1)
  })

  it('reports remaining against the effective plan, not the billed one', () => {
    const lapsed = account({ plan: 'pro', active: false })
    expect(remaining(lapsed, 'credits')).toBe(PLANS.free.limits.aiCredits)
  })
})

describe('device limits', () => {
  it.each<[PlanId, number, boolean]>([
    ['free', 1, true],
    ['free', 0, false],
    ['standard', 2, true],
    ['pro', 2, false]
  ])('%s with %i devices signed in → at limit: %s', (plan, devices, expected) => {
    expect(atDeviceLimit(account({ plan, usage: { ...emptyUsage(), devices } }))).toBe(expected)
  })

  it('caps Scale at Pro rather than granting it everything', () => {
    // Scale is quoted, not sold, so nothing self-serve can set it. Giving it
    // Pro's limits means a plan set by mistake cannot hand out more than the
    // tier above it; a real agreement raises the cap deliberately.
    const many = account({ plan: 'scale', usage: { ...emptyUsage(), devices: 500 } })
    expect(atDeviceLimit(many)).toBe(true)
    const few = account({ plan: 'scale', usage: { ...emptyUsage(), devices: 1 } })
    expect(atDeviceLimit(few)).toBe(false)
  })
})

describe('allowance windows', () => {
  it('starts weekly windows on Monday', () => {
    // 2026-09-02 is a Wednesday.
    expect(windowStart('week', new Date('2026-09-02T12:00:00Z')).toISOString()).toBe('2026-08-31T00:00:00.000Z')
  })

  it('keeps Sunday in the week that began the Monday before', () => {
    expect(windowStart('week', new Date('2026-09-06T23:59:00Z')).toISOString()).toBe('2026-08-31T00:00:00.000Z')
  })

  it('starts monthly windows on the first', () => {
    expect(windowStart('month', new Date('2026-09-17T12:00:00Z')).toISOString()).toBe('2026-09-01T00:00:00.000Z')
  })

  it('never rolls a lifetime window over', () => {
    expect(windowElapsed('lifetime', '2020-01-01T00:00:00.000Z')).toBe(false)
  })

  it('resets usage recorded before the current window', () => {
    const at = new Date('2026-09-02T12:00:00Z')
    expect(windowElapsed('week', '2026-08-30T00:00:00.000Z', at)).toBe(true)
    expect(windowElapsed('week', '2026-09-01T00:00:00.000Z', at)).toBe(false)
    expect(windowElapsed('month', '2026-08-31T23:00:00.000Z', at)).toBe(true)
  })

  it('treats an unparseable stamp as expired rather than trusting it', () => {
    expect(windowElapsed('month', 'not-a-date')).toBe(true)
  })
})

describe('AI features are on every plan', () => {
  it('sells no AI feature by tier except recap slides', () => {
    // Search by meaning, the slide builder, the assistant and the schedule
    // importer were Standard-only to ration AutoSermon Cloud. Credits ration
    // it now, so no plan sells them.
    expect(Object.keys(FEATURE_LABELS).sort()).toEqual(
      ['advancedExport', 'aiImagesHd', 'cloudTranscription', 'proPresenter', 'recapSlides', 'webOutput'].sort()
    )
    expect([...PLANS.free.features]).toEqual(['cloudTranscription'])
    expect([...PLANS.standard.features]).toEqual(['cloudTranscription', 'proPresenter', 'webOutput'])
  })
})

describe('AutoSermon Cloud AI gate', () => {
  const now = (): string => new Date().toISOString()

  it('asks a signed-out app to sign in or bring a key', () => {
    const g = cloudAiGate(signedOutAccount())
    expect(g).toMatchObject({ allowed: false, reason: 'signin', needs: null, message: CLOUD_SIGN_IN })
    expect(CLOUD_SIGN_IN).toBe('Sign in for AutoSermon Cloud, or add an AI provider key.')
  })

  it('opens on every plan, Free included, while credits last', () => {
    for (const plan of ['free', 'standard', 'pro'] as PlanId[]) {
      expect(cloudAiGate(account({ plan })).allowed, plan).toBe(true)
    }
  })

  it('refuses a lapsed subscription rather than dropping it to Free credits', () => {
    const g = cloudAiGate(account({ plan: 'pro', active: false }))
    expect(g).toMatchObject({ allowed: false, reason: 'upgrade', needs: null, message: CLOUD_INACTIVE })
  })

  it('refuses spent credits with the way out, naming the next plan when there is one', () => {
    const free = cloudAiGate(account({ plan: 'free', usage: { ...emptyUsage(), since: now(), credits: 200 } }))
    expect(free).toMatchObject({ allowed: false, reason: 'quota' })
    expect(free.needs?.id).toBe('standard')
    expect(free.message).toBe('This week’s AI credits are used up; upgrade to Standard or add an AI provider key.')

    const pro = cloudAiGate(account({ plan: 'pro', usage: { ...emptyUsage(), since: now(), credits: 40_000 } }))
    expect(pro.needs).toBeNull()
    expect(pro.message).toBe('This month’s AI credits are used up; add an AI provider key to keep going.')
  })

  it('lets the last credit be spent', () => {
    const one = account({ plan: 'free', usage: { ...emptyUsage(), since: now(), credits: 199 } })
    expect(cloudAiGate(one).allowed).toBe(true)
  })

  it('keeps recap slides on Cloud a Pro feature', () => {
    const g = cloudAiGate(account({ plan: 'standard' }), 'recapSlides')
    expect(g).toMatchObject({ allowed: false, reason: 'upgrade', message: 'Sermon recap slides is included with Pro.' })
    expect(g.needs?.id).toBe('pro')
    expect(cloudAiGate(account({ plan: 'pro' }), 'recapSlides').allowed).toBe(true)
  })
})
