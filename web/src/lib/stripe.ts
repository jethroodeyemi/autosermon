/**
 * Stripe: the client, the price lookup, and the mapping back to a plan.
 *
 * Price ids are never written down here or in .env. They are resolved at
 * runtime from a stable `lookup_key` (see scripts/stripe-setup.mjs), so a test
 * and a live account can hold different ids without a single line changing.
 *
 * The direction of trust is one-way: Stripe decides what the church is paying
 * for, and this app mirrors it. Nothing in the desktop app or the browser is
 * allowed to assert a plan — only a signature-verified webhook, or a read of
 * the subscription straight from Stripe, may write one.
 */
import Stripe from 'stripe'
import type { PlanId } from './plans'

/** How often a subscription bills. The site advertises both. */
export type BillingPeriod = 'monthly' | 'yearly'

export const isBillingPeriod = (value: unknown): value is BillingPeriod =>
  value === 'monthly' || value === 'yearly'

/** Lookup keys created by scripts/stripe-setup.mjs. */
const LOOKUP: Record<Exclude<PlanId, 'free' | 'scale'>, Record<BillingPeriod, string>> = {
  standard: {
    monthly: 'autosermon_standard_monthly',
    yearly: 'autosermon_standard_yearly'
  },
  pro: {
    monthly: 'autosermon_pro_monthly',
    yearly: 'autosermon_pro_yearly'
  }
}

export const stripeConfigured = (): boolean => Boolean(process.env.STRIPE_SECRET_KEY)

let client: Stripe | null = null

/** Throws rather than returning null: every caller needs it or must not run. */
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('Billing is not configured on this deployment.')
  if (!client) client = new Stripe(key)
  return client
}

/** A plan a church can actually buy. */
export type PaidPlan = keyof typeof LOOKUP

export const isPaidPlan = (value: string): value is PaidPlan => value in LOOKUP

/**
 * The live price for a plan.
 *
 * Looked up every time rather than cached: a price archived and replaced in
 * the Stripe dashboard must take effect without a redeploy, and this runs once
 * per checkout, not once per request.
 */
export async function priceFor(plan: PaidPlan, period: BillingPeriod = 'monthly'): Promise<Stripe.Price> {
  const lookup = LOOKUP[plan][period]
  const found = await stripe().prices.list({ lookup_keys: [lookup], active: true, limit: 1 })
  const price = found.data[0]
  if (!price) {
    /*
     * Refuse rather than fall back to the other period.
     *
     * Quietly billing monthly when yearly was chosen is how a church gets
     * charged $168 for the $156 the site quoted it. If a period is offered it
     * must exist in Stripe, and if it does not the operator is told so.
     */
    throw new Error(
      `No active Stripe price for ${plan} ${period} (lookup key ${lookup}). ` +
        'Run: node scripts/stripe-setup.mjs'
    )
  }
  return price
}

/**
 * Which plan a Stripe subscription represents.
 *
 * Reads the metadata this app stamps on its own prices, and falls back to the
 * lookup key. Returns null for a subscription that is not ours, so a stray
 * webhook cannot silently grant a plan.
 */
export function planOfSubscription(sub: Stripe.Subscription): PaidPlan | null {
  const item = sub.items.data[0]
  if (!item) return null
  const price = item.price
  const tagged = price.metadata?.autosermon_plan
  if (tagged && isPaidPlan(tagged)) return tagged
  const key = price.lookup_key ?? ''
  for (const [plan, periods] of Object.entries(LOOKUP)) {
    if (Object.values(periods).includes(key)) return plan as PaidPlan
  }
  return null
}

/** Which period a subscription bills on, for the workspace to report. */
export function periodOfSubscription(sub: Stripe.Subscription): BillingPeriod {
  return sub.items.data[0]?.price.recurring?.interval === 'year' ? 'yearly' : 'monthly'
}

/** Maps Stripe's status onto the app's, which is a deliberately smaller set. */
export function statusOfSubscription(sub: Stripe.Subscription): 'ACTIVE' | 'PAST_DUE' | 'CANCELED' {
  switch (sub.status) {
    case 'active':
    case 'trialing':
      return 'ACTIVE'
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return 'PAST_DUE'
    default:
      return 'CANCELED'
  }
}

/** Where Stripe should send the operator back to. */
export function appUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  return `${base}${path}`
}
