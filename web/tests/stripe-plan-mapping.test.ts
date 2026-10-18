/**
 * Which tier a Stripe subscription pays for, read the way the webhook reads it.
 *
 * Getting this wrong in the "not ours" direction drops a paying church to Free
 * at its next renewal, so the cases here are the prices that lose the usual
 * clues: one whose lookup key has moved to a newer price, one made in the
 * Stripe dashboard with no tag, and one for a tier switched off. Nothing here
 * talks to Stripe.
 */
import type Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { PLAN_SEED } from '@/lib/plan-seed'
import { catalogFrom } from '@/lib/plans'
import { planOfSubscription } from '@/lib/stripe'

const catalog = catalogFrom(PLAN_SEED)

/** A subscription on one price, with the clues the test gives it. */
const subscription = (
  price: { metadata?: Record<string, string>; lookup_key?: string | null },
  metadata: Record<string, string> = { organizationId: 'org_1' }
): Stripe.Subscription =>
  ({
    id: 'sub_1',
    metadata,
    items: { data: [{ price: { id: 'price_1', metadata: {}, lookup_key: null, ...price } }] }
  }) as unknown as Stripe.Subscription

const tierOf = (sub: Stripe.Subscription): string | null => planOfSubscription(sub, catalog)?.id ?? null

describe('planOfSubscription', () => {
  it('reads the tier this app tags its prices with first', () => {
    const sub = subscription({ metadata: { autosermon_plan: 'pro' }, lookup_key: 'autosermon_standard_monthly' })
    expect(tierOf(sub)).toBe('pro')
  })

  it('falls back to the lookup key', () => {
    expect(tierOf(subscription({ lookup_key: 'autosermon_standard_yearly' }))).toBe('standard')
  })

  it('falls back to the tier checkout stamped on the subscription, for an untagged price whose key has moved', () => {
    const sub = subscription({}, { organizationId: 'org_1', autosermon_plan: 'standard' })
    expect(tierOf(sub)).toBe('standard')
  })

  it('prefers the price over the subscription, which a plan switch in the portal leaves as it was', () => {
    const sub = subscription({ lookup_key: 'autosermon_pro_monthly' }, { organizationId: 'org_1', autosermon_plan: 'standard' })
    expect(tierOf(sub)).toBe('pro')
  })

  it('maps a tier that is switched off', () => {
    const off = catalogFrom(PLAN_SEED.map((t) => (t.id === 'standard' ? { ...t, active: false } : t)))
    const sub = subscription({ lookup_key: 'autosermon_standard_monthly' })
    expect(planOfSubscription(sub, off)).toMatchObject({ id: 'standard', active: false })
  })

  it('answers null for a subscription that is not ours, so nothing is granted by it', () => {
    expect(tierOf(subscription({ lookup_key: 'someone_elses_price' }))).toBeNull()
    expect(tierOf(subscription({ metadata: { autosermon_plan: 'free' } }, { autosermon_plan: 'free' }))).toBeNull()
    expect(tierOf(subscription({ metadata: { autosermon_plan: 'enterprise' } }))).toBeNull()
    expect(planOfSubscription({ id: 'sub_empty', metadata: {}, items: { data: [] } } as unknown as Stripe.Subscription, catalog)).toBeNull()
  })
})
