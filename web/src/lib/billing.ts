/**
 * Starting a checkout, and opening the customer portal.
 *
 * Shared by the desktop's gateway route and the workspace's own actions so
 * there is exactly one description of how a church starts paying.
 */
import type Stripe from 'stripe'
import { CONTACT_EMAIL } from './contact'
import { prisma } from './db'
import { planCatalog } from './plan-catalog'
import type { CheckoutProblem } from './plan-rules'
import { appUrl, priceFor, PriceMismatch, stripe, type BillingPeriod } from './stripe'

/**
 * A refusal written for the person paying, safe to show as it is.
 *
 * Anything else thrown on the way to Stripe (its own errors, a missing price)
 * is for the server log: the routes answer those with a generic message.
 * `status` is what the route answers with: 400 when the plan asked for cannot
 * be bought, 503 when it cannot be bought right now, and 502, as these always
 * were, for the rest.
 */
export class BillingRefusal extends Error {
  constructor(
    message: string,
    readonly status = 502
  ) {
    super(message)
  }
}

/** The status a billing route answers a thrown error with. */
export const billingStatus = (err: unknown): number => (err instanceof BillingRefusal ? err.status : 502)

/** Unknown ids, Free and quoted tiers all read the same: none of them is bought here. */
const NOT_FOR_SALE = 'That plan cannot be bought.'

const unavailable = (name: string): string =>
  `${name} cannot be bought right now. Try again later, or email ${CONTACT_EMAIL}.`

/** What the buyer is told when the tier asked for cannot be checked out. */
function checkoutRefusal(problem: CheckoutProblem, name = 'That plan'): BillingRefusal {
  switch (problem) {
    case 'not-offered':
      return new BillingRefusal(`${name} is no longer offered. Choose another plan.`, 400)
    case 'no-yearly':
      return new BillingRefusal(`${name} is billed monthly only. Choose Monthly.`, 400)
    case 'unavailable':
      return new BillingRefusal(unavailable(name), 503)
    default:
      return new BillingRefusal(NOT_FOR_SALE, 400)
  }
}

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
  /** A tier id, as the caller sent it: checked here against the catalogue. */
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
 *
 * The tier is checked first, against a fresh read of the catalogue: a tier the
 * owner switched off a moment ago is refused here even while a cached page
 * still lists it, and so is a church already paying asking for one.
 */
export async function checkoutUrl(input: CheckoutInput): Promise<string> {
  const catalog = await planCatalog({ fresh: true })
  const offer = catalog.checkoutable(input.plan, input.period)
  if (!offer.ok) throw checkoutRefusal(offer.problem, offer.plan?.name)
  const plan = offer.plan

  const existing = await liveSubscription(input.organizationId)
  if (existing) {
    const portal = await portalUrl(input.organizationId, input.cancelPath)
    if (portal) return portal
    throw new BillingRefusal('You already have a subscription. Open Manage to change your plan.')
  }

  let price: Stripe.Price
  try {
    price = await priceFor(plan, input.period)
  } catch (err) {
    if (!(err instanceof PriceMismatch)) throw err
    console.error('billing:', err.message)
    throw new BillingRefusal(unavailable(plan.name), 503)
  }
  const customer = await customerFor(input.organizationId, input.email, input.orgName)

  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    customer,
    line_items: [{ price: price.id, quantity: 1 }],
    client_reference_id: input.organizationId,
    // Repeated on the subscription so every later webhook can attribute it too.
    subscription_data: {
      metadata: {
        organizationId: input.organizationId,
        autosermon_plan: plan.id,
        autosermon_period: input.period
      }
    },
    metadata: {
      organizationId: input.organizationId,
      autosermon_plan: plan.id,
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
 *
 * The plans it lets a church switch to are the products in the portal's own
 * settings in Stripe, not the tiers on offer here. A tier switched off in
 * PlanTier also has to come off that list, or churches can still move onto
 * it (the webhook records the move, and logs it).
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
