/**
 * The rules every reader applies to a PlanTier row, with nothing attached.
 *
 * The owner edits the table by hand, so the cases here are the mistakes a
 * hand edit makes: a tier switched off that must never be (Free), a price
 * with no Stripe key behind it, a yearly key with no yearly figure, a typo in
 * a period. Each must stop the tier being offered rather than break a page,
 * and the seeded rows must pass untouched.
 */
import { describe, expect, it } from 'vitest'
import { PLAN_SEED, type PlanTierRow } from '../src/lib/plan-seed'
import {
  BILLABLE_IDS,
  bulletsOf,
  checkoutProblems,
  formatPlanPrice,
  planProblems,
  type CheckoutFields
} from '../src/lib/plan-rules'
import { toDbPlan } from '../src/lib/plans'

const tier = (id: string, change: Partial<Record<keyof PlanTierRow, unknown>> = {}): Record<string, unknown> => ({
  ...PLAN_SEED.find((t) => t.id === id)!,
  ...change
})

describe('planProblems', () => {
  it.each(PLAN_SEED.map((t) => [t.id, t] as const))('passes the seeded %s row', (_id, row) => {
    expect(planProblems(row)).toEqual([])
  })

  it('never lets Free be switched off, quoted, priced or sold through Stripe', () => {
    expect(planProblems(tier('free', { active: false }))).toContain('the free tier switched off')
    expect(planProblems(tier('free', { quoted: true }))).toContain('the free tier quoted')
    expect(planProblems(tier('free', { priceMonthly: 500 }))).toContain('a price on the free tier')
    expect(planProblems(tier('free', { stripeLookupMonthly: 'autosermon_free' }))).toContain('lookup keys on the free tier')
  })

  it('keeps a quoted tier out of Checkout', () => {
    expect(planProblems(tier('scale', { stripeLookupMonthly: 'autosermon_scale_monthly' }))).toEqual([
      'lookup keys on a quoted tier'
    ])
  })

  it('sells through Checkout only a tier a subscription can record', () => {
    /*
     * Subscription.plan is the FREE / STANDARD / PRO enum: a church that paid
     * for any other tier would be written down as Free by the webhook. So a new
     * tier, or Scale unquoted, can be listed only as quoted.
     */
    const unrecordable = 'an id a subscription cannot record yet, so it can only be quoted (set quoted to true)'
    const sold = {
      id: 'church',
      name: 'Church',
      sortOrder: 5,
      stripeLookupMonthly: 'autosermon_church_monthly',
      stripeLookupYearly: 'autosermon_church_yearly'
    }
    expect(planProblems(tier('standard', sold))).toEqual([unrecordable])
    const scaleSold = { quoted: false, priceMonthly: 9000, stripeLookupMonthly: 'autosermon_scale_monthly' }
    expect(planProblems(tier('scale', scaleSold))).toEqual([unrecordable])
    // Quoted, a new tier is fine.
    expect(planProblems(tier('scale', { id: 'church', name: 'Church' }))).toEqual([])
  })

  it('knows the tiers a subscription can record as the ones Subscription.plan names', () => {
    expect(BILLABLE_IDS.map(toDbPlan)).toEqual(['FREE', 'STANDARD', 'PRO'])
    expect(toDbPlan('scale')).toBeNull()
  })

  it('needs a price and a Stripe key for a tier sold through Checkout', () => {
    expect(planProblems(tier('standard', { priceMonthly: 0 }))).toContain('no monthly price')
    expect(planProblems(tier('standard', { stripeLookupMonthly: null }))).toContain('no monthly lookup key')
    expect(planProblems(tier('standard', { stripeLookupMonthly: '  ' }))).toContain('an empty monthly lookup key')
  })

  it('pairs a yearly price with a yearly key', () => {
    const mismatch = 'a yearly price without a yearly lookup key, or the reverse'
    expect(planProblems(tier('pro', { priceYearly: null }))).toContain(mismatch)
    expect(planProblems(tier('pro', { stripeLookupYearly: null }))).toContain(mismatch)
    // Monthly only is fine, as long as both are gone.
    expect(planProblems(tier('pro', { priceYearly: null, stripeLookupYearly: null }))).toEqual([])
    expect(planProblems(tier('pro', { priceYearly: 0 }))).toContain('a yearly price of nothing')
  })

  it('refuses limits and prices that are not whole, non-negative numbers', () => {
    expect(planProblems(tier('pro', { devices: -1 }))).toContain('no devices limit')
    expect(planProblems(tier('pro', { aiCredits: 1.5 }))).toContain('no aiCredits limit')
    expect(planProblems(tier('pro', { cloudMinutes: '3600' }))).toContain('no cloudMinutes limit')
    expect(planProblems(tier('pro', { priceMonthly: Number.NaN }))).toContain('no monthly price')
  })

  it('refuses a period, an id, a currency or a name it cannot read', () => {
    expect(planProblems(tier('pro', { creditPeriod: 'FORTNIGHT' }))).toContain('no credit period')
    expect(planProblems(tier('pro', { minutePeriod: 'month' }))).toContain('no minute period')
    expect(planProblems(tier('pro', { id: 'Pro Plus' }))).toContain('an id that is not lower-case letters, digits and hyphens')
    expect(planProblems(tier('pro', { currency: 'USD' }))).toContain('no currency')
    expect(planProblems(tier('pro', { name: '  ' }))).toContain('no name')
    expect(planProblems(tier('pro', { name: 'x'.repeat(61) }))).toContain('a name over 60 characters')
  })

  it('needs lists for features and bullets, but not that every feature be known', () => {
    expect(planProblems(tier('pro', { features: 'webOutput' }))).toContain('no feature list')
    expect(planProblems(tier('pro', { features: [1, 2] }))).toContain('no feature list')
    expect(planProblems(tier('pro', { bullets: { text: 'x' } }))).toContain('no bullet list')
    // An unknown id is left out by the reader, not a reason to stop selling the tier.
    expect(planProblems(tier('pro', { features: ['webOutput', 'teleport'] }))).toEqual([])
  })

  it('answers something rather than throwing for a value that is not a row', () => {
    expect(planProblems(null)).toEqual(['not a row'])
    expect(planProblems('free')).toEqual(['not a row'])
  })
})

describe('bulletsOf', () => {
  it('reads objects, tags and plain strings, and leaves out the rest', () => {
    const { bullets, dropped } = bulletsOf([
      { text: 'Everything in Free' },
      { text: '15,000 AI credits / month', cloud: 'ai' },
      { text: 'Odd tag', cloud: 'teleport' },
      'A plain string',
      { text: '   ' },
      { words: 'no text' },
      42
    ])
    expect(bullets).toEqual([
      { text: 'Everything in Free' },
      { text: '15,000 AI credits / month', cloud: 'ai' },
      { text: 'Odd tag' },
      { text: 'A plain string' }
    ])
    expect(dropped).toBe(3)
  })

  it('has nothing to read in something that is not a list', () => {
    expect(bulletsOf('Everything')).toEqual({ bullets: [], dropped: 0 })
  })
})

describe('checkoutProblems', () => {
  const standard: CheckoutFields = {
    id: 'standard',
    active: true,
    quoted: false,
    price: { monthly: 1400, yearly: 15_600 },
    lookup: { monthly: 'autosermon_standard_monthly', yearly: 'autosermon_standard_yearly' }
  }

  it('lets a tier on sale be bought in either period', () => {
    expect(checkoutProblems(standard, 'monthly')).toEqual([])
    expect(checkoutProblems(standard, 'yearly')).toEqual([])
  })

  it('never sells Free or a quoted tier', () => {
    expect(checkoutProblems({ ...standard, id: 'free', price: { monthly: 0, yearly: null } }, 'monthly')).toEqual([
      'not-for-sale'
    ])
    expect(checkoutProblems({ ...standard, quoted: true }, 'monthly')).toEqual(['not-for-sale'])
  })

  it('never sells a tier a subscription cannot record, whatever its row says', () => {
    const church = { ...standard, id: 'church', lookup: { monthly: 'autosermon_church_monthly', yearly: null } }
    expect(checkoutProblems(church, 'monthly')).toEqual(['not-for-sale'])
  })

  it('says a switched-off tier is no longer offered, and a tier it cannot read is unavailable', () => {
    expect(checkoutProblems({ ...standard, active: false }, 'monthly')).toEqual(['not-offered'])
    expect(checkoutProblems({ ...standard, standIn: true }, 'monthly')).toEqual(['unavailable'])
  })

  it('refuses yearly for a tier that bills monthly only', () => {
    const monthlyOnly = { ...standard, price: { monthly: 1400, yearly: null }, lookup: { ...standard.lookup, yearly: null } }
    expect(checkoutProblems(monthlyOnly, 'monthly')).toEqual([])
    expect(checkoutProblems(monthlyOnly, 'yearly')).toEqual(['no-yearly'])
  })

  it('puts the most important reason first', () => {
    expect(checkoutProblems({ ...standard, quoted: true, active: false }, 'yearly')[0]).toBe('not-for-sale')
  })
})

describe('formatPlanPrice', () => {
  it('drops the cents from a whole amount, as the pricing page always has', () => {
    expect(formatPlanPrice(0)).toBe('$0')
    expect(formatPlanPrice(1400)).toBe('$14')
    expect(formatPlanPrice(15_600)).toBe('$156')
  })

  it('keeps both places when there are cents', () => {
    expect(formatPlanPrice(1250)).toBe('$12.50')
  })

  it('names another currency in its own symbol', () => {
    expect(formatPlanPrice(1400, 'eur')).toBe('€14')
  })
})
