/**
 * Starting a checkout for a plan tier, with the database and Stripe stood in.
 *
 * A price edited in the PlanTier table does not change Stripe, so the one
 * promise here is that a church is never charged a figure the page did not
 * show it: when Stripe's price for a tier's lookup key disagrees with the
 * row, the checkout is refused before anything is created in Stripe. And a
 * tier the owner switched off is refused in words that say so, before the
 * already-paying branch can send anyone to the portal for it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_SEED, type PlanTierRow } from '@/lib/plan-seed'

const fake = vi.hoisted(() => ({
  tiers: [] as Array<Record<string, unknown>>,
  subscription: { stripeCustomerId: null as string | null, stripeSubscriptionId: null as string | null },
  /** What Stripe holds under each lookup key. */
  prices: new Map<string, { id: string; unit_amount: number; currency: string; recurring: { interval: string; interval_count: number } }>(),
  calls: [] as string[]
}))

vi.mock('@/lib/db', () => ({
  prisma: {
    planTier: { findMany: async () => fake.tiers },
    subscription: {
      findUnique: async () => ({ ...fake.subscription }),
      update: async () => undefined
    }
  }
}))

vi.mock('stripe', () => ({
  default: class {
    constructor() {
      return {
        prices: {
          list: async ({ lookup_keys }: { lookup_keys: string[] }) => {
            fake.calls.push(`prices.list ${lookup_keys[0]}`)
            const price = fake.prices.get(lookup_keys[0])
            return { data: price ? [price] : [] }
          }
        },
        customers: {
          create: async () => {
            fake.calls.push('customers.create')
            return { id: 'cus_checkout_test' }
          }
        },
        checkout: {
          sessions: {
            create: async (args: { line_items: Array<{ price: string }> }) => {
              fake.calls.push(`sessions.create ${args.line_items[0].price}`)
              return { url: 'https://checkout.stripe.test/c/pay' }
            }
          }
        },
        subscriptions: { retrieve: async () => ({ id: 'sub_live', status: 'active' }) },
        billingPortal: { sessions: { create: async () => ({ url: 'https://billing.stripe.test/p/session' }) } }
      }
    }
  }
}))

import { BillingRefusal, checkoutUrl } from '@/lib/billing'
import { invalidatePlanCatalog } from '@/lib/plan-catalog'

const rows = (changes: Record<string, Partial<PlanTierRow>> = {}): Array<Record<string, unknown>> =>
  PLAN_SEED.map((t) => ({ ...t, ...changes[t.id], createdAt: new Date(), updatedAt: new Date() }))

/** Stripe as stripe-setup.mjs leaves it: one price per lookup key, at the seeded figure. */
const stripePrices = (): void => {
  fake.prices.clear()
  for (const t of PLAN_SEED) {
    if (t.stripeLookupMonthly) {
      fake.prices.set(t.stripeLookupMonthly, {
        id: `price_${t.id}_monthly`,
        unit_amount: t.priceMonthly,
        currency: t.currency,
        recurring: { interval: 'month', interval_count: 1 }
      })
    }
    if (t.stripeLookupYearly && t.priceYearly !== null) {
      fake.prices.set(t.stripeLookupYearly, {
        id: `price_${t.id}_yearly`,
        unit_amount: t.priceYearly,
        currency: t.currency,
        recurring: { interval: 'year', interval_count: 1 }
      })
    }
  }
}

const checkout = (plan: string, period: 'monthly' | 'yearly' = 'monthly'): Promise<string> =>
  checkoutUrl({
    organizationId: 'org-checkout',
    email: 'media@church.test',
    orgName: 'Checkout Church',
    plan,
    period,
    successPath: '/workspace?checkout=done',
    cancelPath: '/workspace?checkout=cancelled'
  })

/** The refusal a checkout ends in, as the route would answer it. */
const refusal = async (promise: Promise<unknown>): Promise<{ status: number; message: string }> => {
  try {
    await promise
  } catch (err) {
    expect(err).toBeInstanceOf(BillingRefusal)
    return { status: (err as BillingRefusal).status, message: (err as Error).message }
  }
  throw new Error('the checkout was not refused')
}

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_offline_only')
  fake.tiers = rows()
  fake.subscription = { stripeCustomerId: null, stripeSubscriptionId: null }
  fake.calls.length = 0
  stripePrices()
  invalidatePlanCatalog()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('a tier on sale', () => {
  it('checks out at the price its lookup key names, in either period', async () => {
    expect(await checkout('standard')).toBe('https://checkout.stripe.test/c/pay')
    expect(await checkout('pro', 'yearly')).toBe('https://checkout.stripe.test/c/pay')
    expect(fake.calls).toContain('sessions.create price_standard_monthly')
    expect(fake.calls).toContain('sessions.create price_pro_yearly')
  })
})

describe('what cannot be bought', () => {
  it('reads as it always has for an unknown id, Free and a quoted tier', async () => {
    for (const plan of ['enterprise', 'free', 'scale', 'PRO', '']) {
      expect(await refusal(checkout(plan)), plan).toEqual({ status: 400, message: 'That plan cannot be bought.' })
    }
    expect(fake.calls).toEqual([])
  })

  it('never sells a tier a subscription cannot record, even with a Stripe price behind it', async () => {
    /*
     * The webhook could only write such a church down as Free while Stripe
     * billed it. The CHECK constraints refuse the row; this is a database
     * without them.
     */
    const standard = PLAN_SEED.find((t) => t.id === 'standard')!
    fake.tiers = [
      ...rows(),
      {
        ...standard,
        id: 'church',
        name: 'Church',
        sortOrder: 5,
        stripeLookupMonthly: 'autosermon_church_monthly',
        stripeLookupYearly: null,
        priceYearly: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    ]
    fake.prices.set('autosermon_church_monthly', {
      id: 'price_church_monthly',
      unit_amount: standard.priceMonthly,
      currency: 'usd',
      recurring: { interval: 'month', interval_count: 1 }
    })
    expect(await refusal(checkout('church'))).toEqual({ status: 400, message: 'That plan cannot be bought.' })
    expect(fake.calls).toEqual([])
  })

  it('says a switched-off tier is no longer offered, even to a church already paying', async () => {
    fake.tiers = rows({ standard: { active: false } })
    fake.subscription = { stripeCustomerId: 'cus_paying', stripeSubscriptionId: 'sub_live' }
    expect(await refusal(checkout('standard'))).toEqual({
      status: 400,
      message: 'Standard is no longer offered. Choose another plan.'
    })
    // Refused before the portal branch: nothing in Stripe was asked.
    expect(fake.calls).toEqual([])
  })

  it('refuses yearly for a tier that bills monthly only', async () => {
    fake.tiers = rows({ pro: { priceYearly: null, stripeLookupYearly: null } })
    expect(await refusal(checkout('pro', 'yearly'))).toEqual({
      status: 400,
      message: 'Pro is billed monthly only. Choose Monthly.'
    })
  })
})

describe('a price edited in the table but not in Stripe', () => {
  it('is refused before a customer or a session is created', async () => {
    fake.tiers = rows({ standard: { priceMonthly: 1600 } })
    expect(await refusal(checkout('standard'))).toEqual({
      status: 503,
      message: 'Standard cannot be bought right now. Try again later, or email hello@autosermon.app.'
    })
    expect(fake.calls).toEqual(['prices.list autosermon_standard_monthly'])
    // The operator is told what to fix; the buyer is not.
    expect(String(vi.mocked(console.error).mock.calls[0]?.[1])).toMatch(/autosermon_standard_monthly charges 1400 usd/)
  })

  it('is refused for a yearly figure, a currency or a billing interval that differ too', async () => {
    fake.tiers = rows({ pro: { priceYearly: 30_000 } })
    expect((await refusal(checkout('pro', 'yearly'))).status).toBe(503)

    fake.tiers = rows({ pro: { currency: 'cad' } })
    invalidatePlanCatalog()
    expect((await refusal(checkout('pro'))).status).toBe(503)

    fake.tiers = rows()
    fake.prices.set('autosermon_pro_monthly', { ...fake.prices.get('autosermon_pro_monthly')!, recurring: { interval: 'year', interval_count: 1 } })
    expect((await refusal(checkout('pro'))).status).toBe(503)
    expect(fake.calls.filter((c) => c.startsWith('customers') || c.startsWith('sessions'))).toEqual([])
  })

  it('still fails loudly, for the operator, when Stripe has no price at all', async () => {
    fake.prices.delete('autosermon_pro_monthly')
    await expect(checkout('pro')).rejects.toThrow(/No active Stripe price for pro monthly/)
  })
})
