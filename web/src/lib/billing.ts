/**
 * Starting a checkout, and opening the customer portal.
 *
 * Shared by the desktop's gateway route and the workspace's own actions so
 * there is exactly one description of how a church starts paying.
 */
import { prisma } from './db'
import { appUrl, isPaidPlan, priceFor, stripe, type BillingPeriod, type PaidPlan } from './stripe'

/**
 * A refusal written for the person paying, safe to show as it is.
 *
 * Anything else thrown on the way to Stripe (its own errors, a missing price)
 * is for the server log: the routes answer those with a generic message.
 */
export class BillingRefusal extends Error {}

/** What a billing route answers when this deployment has no Stripe key. */
export const PAYMENTS_OFF = 'Payments are unavailable right now. Try again later.'

/** The words a route shows for a failure that is not a BillingRefusal. */
export const CHECKOUT_FAILED = 'Could not open checkout. Try again.'
export const BILLING_FAILED = 'Could not open billing. Try again.'

/** The message to show for a thrown billing error, logging what is not shown. */
export function billingMessage(err: unknown, fallback: string): string {
  if (err instanceof BillingRefusal) return err.message
  console.error('billing:', err instanceof Error ? err.message : err)
  return fallback
}

/**
 * Ensures the organization has a Stripe customer, and returns its id.
 *
 * Created lazily on the first checkout rather than at sign-up, so a church
 * that never pays leaves nothing behind in Stripe. Shared with the Bible
 * store's checkout (lib/bibles.ts), so one church is one Stripe customer.
 */
export async function customerFor(organizationId: string, email: string, name: string): Promise<string> {
  const sub = await prisma.subscription.findUnique({ where: { organizationId } })
  if (sub?.stripeCustomerId) return sub.stripeCustomerId

  const customer = await stripe().customers.create({
    email,
    name,
    metadata: { organizationId }
  })

  await prisma.subscription.update({
    where: { organizationId },
    data: { stripeCustomerId: customer.id }
  })
  return customer.id
}

export interface CheckoutInput {
  organizationId: string
  email: string
  orgName: string
  plan: string
  /** Monthly or yearly. The site advertises both, so both must be buyable. */
  period: BillingPeriod
  /** Where to land after paying. Same-origin path, already validated. */
  successPath: string
  cancelPath: string
}

/**
 * Whether this organization already has a subscription Stripe considers live.
 *
 * A church in this state must change plan, not buy a second one.
 */
async function liveSubscription(organizationId: string): Promise<string | null> {
  const sub = await prisma.subscription.findUnique({ where: { organizationId } })
  if (!sub?.stripeSubscriptionId) return null
  try {
    const live = await stripe().subscriptions.retrieve(sub.stripeSubscriptionId)
    const over = live.status === 'canceled' || live.status === 'incomplete_expired'
    return over ? null : live.id
  } catch {
    // Gone from Stripe entirely: nothing to protect, let the checkout proceed.
    return null
  }
}

/**
 * A Stripe url that moves the church onto one plan.
 *
 * `client_reference_id` carries the organization so the webhook can attribute
 * the payment without trusting anything the browser sends back.
 *
 * A church that is already paying is sent to the customer portal instead of a
 * second Checkout Session. Checkout in subscription mode does not replace an
 * existing subscription — it adds one — so pressing Choose on a different tier
 * left a church paying for both, with only the newer one visible in its
 * workspace. The portal switches the plan on the subscription that exists, and
 * prorates it, which is what "change plan" has always meant here.
 */
export async function checkoutUrl(input: CheckoutInput): Promise<string> {
  if (!isPaidPlan(input.plan)) throw new BillingRefusal('That plan cannot be bought.')
  const plan: PaidPlan = input.plan

  const existing = await liveSubscription(input.organizationId)
  if (existing) {
    const portal = await portalUrl(input.organizationId, input.cancelPath)
    if (portal) return portal
    throw new BillingRefusal('You already have a subscription. Open Manage to change your plan.')
  }

  const customer = await customerFor(input.organizationId, input.email, input.orgName)
  const price = await priceFor(plan, input.period)

  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    customer,
    line_items: [{ price: price.id, quantity: 1 }],
    client_reference_id: input.organizationId,
    // Repeated on the subscription so every later webhook can attribute it too.
    subscription_data: {
      metadata: {
        organizationId: input.organizationId,
        autosermon_plan: plan,
        autosermon_period: input.period
      }
    },
    metadata: {
      organizationId: input.organizationId,
      autosermon_plan: plan,
      autosermon_period: input.period
    },
    success_url: appUrl(input.successPath),
    cancel_url: appUrl(input.cancelPath),
    allow_promotion_codes: true
  })

  if (!session.url) throw new Error('Stripe did not return a checkout url.')
  return session.url
}

/**
 * The Stripe customer portal, for changing or cancelling an existing plan.
 *
 * Card details, plan switches and cancellation all live there rather than
 * being rebuilt here: it is Stripe's job, and it keeps this app off the path
 * of anything that touches a card.
 */
export async function portalUrl(organizationId: string, returnPath: string): Promise<string | null> {
  const sub = await prisma.subscription.findUnique({ where: { organizationId } })
  if (!sub?.stripeCustomerId) return null

  const session = await stripe().billingPortal.sessions.create({
    customer: sub.stripeCustomerId,
    return_url: appUrl(returnPath)
  })
  return session.url
}
