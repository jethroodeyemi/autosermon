import { describe, expect, it } from 'vitest'
import {
  PLANS,
  atDeviceLimit,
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
    expect(PLANS.ultra.price).toBe(99)
  })

  it('discounts yearly billing by 10%', () => {
    expect(yearlyMonthly(PLANS.standard)).toBe(13)
    expect(yearlyMonthly(PLANS.pro)).toBe(27)
  })

  it('keeps Ultra off the sellable list', () => {
    expect(PLANS.ultra.available).toBe(false)
    expect(lowestPlanWith('recapSlides')?.id).toBe('pro')
  })

  it('publishes the device ladder from the pricing page', () => {
    expect(PLANS.free.limits.devices).toBe(1)
    expect(PLANS.standard.limits.devices).toBe(2)
    expect(PLANS.pro.limits.devices).toBe(3)
    expect(PLANS.ultra.limits.devices).toBe(Number.POSITIVE_INFINITY)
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
    const g = gate(account({ plan: 'free' }), 'aiSlideBuilder')
    expect(g.reason).toBe('upgrade')
    expect(g.needs?.id).toBe('standard')
  })

  it('allows a feature the plan includes', () => {
    expect(gate(account(), 'ndi').allowed).toBe(true)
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
    const g = gate(spent, 'aiSlideBuilder', 'credits')
    expect(g.allowed).toBe(false)
    expect(g.reason).toBe('quota')
    expect(g.message).toContain('AI credit')
  })

  it('points a spent plan at the next tier up', () => {
    const spent = account({ plan: 'standard', usage: { ...emptyUsage(), minutes: 1800 } })
    expect(gate(spent, 'cloudTranscription', 'minutes').needs?.id).toBe('pro')
  })

  it('does not offer Ultra as an upgrade while it is unavailable', () => {
    const spent = account({ plan: 'pro', usage: { ...emptyUsage(), minutes: 3600 } })
    expect(gate(spent, 'cloudTranscription', 'minutes').needs).toBeNull()
  })

  it('ignores quota when the action is not metered', () => {
    const spent = account({ plan: 'pro', usage: { ...emptyUsage(), credits: 99_999 } })
    expect(gate(spent, 'ndi').allowed).toBe(true)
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

  it('never limits Ultra', () => {
    const many = account({ plan: 'ultra', usage: { ...emptyUsage(), devices: 500 } })
    // Ultra is not sellable yet, so it resolves to its own limits only if active.
    expect(atDeviceLimit(many)).toBe(false)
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
