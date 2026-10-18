/**
 * Stripe: the client, the price lookup, and the mapping back to a plan.
 *
 * Price ids are never written down here or in .env. They are resolved at
 * runtime from a stable `lookup_key` (see scripts/stripe-setup.mjs), so a test
 * and a live account can hold different ids without a single line changing.
 * Each tier's keys are columns of its PlanTier row.
 *
 * The direction of trust is one-way: Stripe decides what the church is paying
 * for, and this app mirrors it. Nothing in the desktop app or the browser is
 * allowed to assert a plan — only a signature-verified webhook, or a read of
 * the subscription straight from Stripe, may write one.
 */
import Stripe from 'stripe'
import type { BillingPeriod } from './plan-rules'
import { FREE_ID } from './plan-rules'
import type { PlanCatalog, PlanDef } from './plans'

export type { BillingPeriod } from './plan-rules'

export const isBillingPeriod = (value: unknown): value is BillingPeriod =>
  value === 'monthly' || value === 'yearly'

export const stripeConfigured = (): boolean => Boolean(process.env.STRIPE_SECRET_KEY)

let client: Stripe | null = null

/** Throws rather than returning null: every caller needs it or must not run. */
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('Billing is not configured on this deployment.')
  if (!client) client = new Stripe(key)
  return client
}

/**
 * Stripe would charge something other than what the site shows.
 *
 * The message is for the server log; the buyer is told only that the tier
 * cannot be bought right now (lib/billing.ts).
 */
export class PriceMismatch extends Error {}

/**
 * The live price for a tier, checked against the tier's own figure.
 *
 * Looked up every time rather than cached: a price archived and replaced in
 * the Stripe dashboard must take effect without a redeploy, and this runs once
 * per checkout, not once per request.
 *
 * A price edited in the database does not change Stripe. If the two disagree
 * the checkout is refused rather than started, so a church is never charged a
 * figure the page did not show it.
 */
export async function priceFor(tier: PlanDef, period: BillingPeriod = 'monthly'): Promise<Stripe.Price> {
  const lookup = tier.lookup[period]
  const expected = period === 'yearly' ? tier.price.yearly : tier.price.monthly
  if (!lookup || expected === null) throw new PriceMismatch(`${tier.id} has no ${period} price to look up.`)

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
      `No active Stripe price for ${tier.id} ${period} (lookup key ${lookup}). ` +
        'Run: node scripts/stripe-setup.mjs'
    )
  }
  const interval = period === 'yearly' ? 'year' : 'month'
  if (
    price.unit_amount !== expected ||
    price.currency !== tier.price.currency ||
    price.recurring?.interval !== interval ||
    (price.recurring?.interval_count ?? 1) !== 1
  ) {
    throw new PriceMismatch(
      `Stripe's ${lookup} charges ${price.unit_amount} ${price.currency} per ${price.recurring?.interval_count ?? 1} ` +
        `${price.recurring?.interval ?? 'one-off'}, but the ${tier.id} tier says ${expected} ${tier.price.currency} per ${interval}. ` +
        'Move the lookup key to a price that matches, or correct the row.'
    )
  }
  return price
}

/**
 * Which tier a Stripe subscription represents.
 *
 * Reads the metadata this app stamps on its own prices, then the lookup key,
 * then the tier checkout stamped on the subscription itself. Every tier
 * counts, switched off or not: a church whose tier was switched off is still
 * paying for it, and reading it as "not ours" would drop that church to Free
 * at its next renewal. Returns null for a subscription that is not ours, so a
 * stray webhook cannot silently grant a plan.
 *
 * The subscription's own tag comes last because a plan switched in the
 * customer portal does not update it. It is there for a price that has lost
 * its lookup key to a new price and was never tagged (one made in the Stripe
 * dashboard): without it, every church still billed on that price would drop
 * to Free at its next renewal.
 */
export function planOfSubscription(sub: Stripe.Subscription, catalog: PlanCatalog): PlanDef | null {
  const item = sub.items.data[0]
  if (!item) return null
  const price = item.price
  const paid = (tier: PlanDef | undefined): PlanDef | null => (tier && tier.id !== FREE_ID ? tier : null)
  const tagged = price.metadata?.autosermon_plan
  const keyed = price.lookup_key
  const stamped = sub.metadata?.autosermon_plan
  return (
    (tagged ? paid(catalog.byId(tagged)) : null) ??
    (keyed ? paid(catalog.byLookupKey(keyed)) : null) ??
    (stamped ? paid(catalog.byId(stamped)) : null)
  )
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
