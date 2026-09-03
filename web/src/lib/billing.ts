/**
 * Starting a checkout, and opening the customer portal.
 *
 * Shared by the desktop's gateway route and the workspace's own actions so
 * there is exactly one description of how a church starts paying.
 */
import { prisma } from './db'
import { appUrl, isPaidPlan, priceFor, stripe, type PaidPlan } from './stripe'

/**
 * Ensures the organization has a Stripe customer, and returns its id.
 *
 * Created lazily on the first checkout rather than at sign-up, so a church
 * that never pays leaves nothing behind in Stripe.
 */
async function customerFor(organizationId: string, email: string, name: string): Promise<string> {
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
  /** Where to land after paying. Same-origin path, already validated. */
  successPath: string
  cancelPath: string
}

/**
 * A Stripe Checkout url for one plan.
 *
 * `client_reference_id` carries the organization so the webhook can attribute
 * the payment without trusting anything the browser sends back.
 */
export async function checkoutUrl(input: CheckoutInput): Promise<string> {
  if (!isPaidPlan(input.plan)) throw new Error('That plan cannot be bought.')
  const plan: PaidPlan = input.plan

  const customer = await customerFor(input.organizationId, input.email, input.orgName)
  const price = await priceFor(plan)

  const session = await stripe().checkout.sessions.create({
    mode: 'subscription',
    customer,
    line_items: [{ price: price.id, quantity: 1 }],
    client_reference_id: input.organizationId,
    // Repeated on the subscription so every later webhook can attribute it too.
    subscription_data: { metadata: { organizationId: input.organizationId, autosermon_plan: plan } },
    metadata: { organizationId: input.organizationId, autosermon_plan: plan },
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
