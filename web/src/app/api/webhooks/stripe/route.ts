/**
 * Stripe's word on what a church is paying for.
 *
 * This is the ONLY place a paid plan is granted. Neither the desktop app nor
 * the browser may assert one: the app polls its entitlements and the workspace
 * renders them, but both read what this writes. A checkout that "succeeded" in
 * the browser proves nothing — the redirect is attacker-controllable, the
 * signature here is not.
 *
 * Events are attributed by the organizationId stamped on the Checkout Session
 * and repeated on the subscription, so a customer id alone is never trusted to
 * identify who is paying.
 *
 * It is also the only place a licensed Bible translation is sold: a completed
 * checkout of that kind records a purchase (lib/bibles.ts), idempotently on
 * the session, and `charge.refunded` for its charge marks it refunded — which
 * the desktop reads at its next check and removes the translation.
 */
import type Stripe from 'stripe'
import { isBibleSession, recordBiblePurchase, recordBibleRefund } from '@/lib/bibles'
import { prisma } from '@/lib/db'
import {
  periodOfSubscription,
  planOfSubscription,
  statusOfSubscription,
  stripe,
  stripeConfigured
} from '@/lib/stripe'
import { freePeriodEnd } from '@/lib/plans'

export const runtime = 'nodejs'

/** Stripe signs the exact bytes, so the raw body is what must be verified. */
export async function POST(req: Request): Promise<Response> {
  if (!stripeConfigured()) {
    return Response.json({ ok: false, error: 'Billing is not configured.' }, { status: 503 })
  }
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) {
    // Refuse rather than process unverified events: without the secret this
    // endpoint would accept anything anyone posted to it.
    return Response.json({ ok: false, error: 'Webhook secret is not configured.' }, { status: 503 })
  }

  const signature = req.headers.get('stripe-signature')
  if (!signature) return Response.json({ ok: false, error: 'Unsigned.' }, { status: 400 })

  const raw = await req.text()
  let event: Stripe.Event
  try {
    event = stripe().webhooks.constructEvent(raw, signature, secret)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'bad signature'
    return Response.json({ ok: false, error: `Signature check failed: ${message}` }, { status: 400 })
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object
        /*
         * A Bible translation is a one-off payment, not a subscription: it is
         * recorded as a purchase for the organization and nothing about the
         * plan changes. Recognised by the kind this app stamped on it.
         */
        if (isBibleSession(session)) {
          await recordBiblePurchase(session)
          break
        }
        if (event.type !== 'checkout.session.completed') break
        const orgId = session.client_reference_id ?? session.metadata?.organizationId
        const subId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id
        if (!orgId || !subId) break
        // Read the subscription back rather than trusting the session's copy:
        // the session is a snapshot from before payment settled.
        // A completed checkout is the one event allowed to introduce a new
        // subscription id, because it is the event that created it.
        await applySubscription(orgId, await stripe().subscriptions.retrieve(subId), { adopt: true })
        break
      }
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const sub = event.data.object
        const orgId = sub.metadata?.organizationId
        if (!orgId) break
        await applySubscription(orgId, sub, { adopt: false })
        break
      }
      case 'charge.refunded': {
        // Only a charge behind a Bible purchase is acted on; any other refund
        // (a subscription's) is Stripe's and the portal's business.
        await recordBibleRefund(event.data.object)
        break
      }
      default:
        // Everything else is noise this app does not act on.
        break
    }
  } catch (err) {
    // 500 so Stripe retries: a database blip must not silently lose a payment.
    const message = err instanceof Error ? err.message : 'handler failed'
    return Response.json({ ok: false, error: message }, { status: 500 })
  }

  return Response.json({ ok: true })
}

/**
 * Mirrors one Stripe subscription onto the organization's row.
 *
 * A subscription that is not one of ours, or that has ended, lands the church
 * back on Free rather than leaving a stale paid plan in force.
 */
async function applySubscription(
  organizationId: string,
  sub: Stripe.Subscription,
  options: { adopt: boolean }
): Promise<void> {
  const existing = await prisma.subscription.findUnique({ where: { organizationId } })
  if (!existing) return

  /*
   * Only the subscription this church is actually on may write its row.
   *
   * Every event used to be mirrored regardless of which subscription it named.
   * A church that had ended an old subscription — or had two, which checkout
   * made possible — could be dropped to FREE mid-month by a
   * customer.subscription.deleted for the one that no longer mattered. The
   * completed-checkout path adopts a new id deliberately; nothing else may.
   */
  if (!options.adopt && existing.stripeSubscriptionId && existing.stripeSubscriptionId !== sub.id) {
    return
  }

  const plan = planOfSubscription(sub)
  const status = statusOfSubscription(sub)
  const item = sub.items.data[0]

  const live = status !== 'CANCELED' && plan !== null
  const periodEnd = item?.current_period_end
    ? new Date(item.current_period_end * 1000)
    : freePeriodEnd()

  await prisma.subscription.update({
    where: { organizationId },
    data: {
      plan: live ? (plan === 'pro' ? 'PRO' : 'STANDARD') : 'FREE',
      status: live ? status : 'ACTIVE',
      // Read off the price Stripe actually billed, not off what was requested:
      // the workspace shows this back to the church as what it is paying.
      period: live && periodOfSubscription(sub) === 'yearly' ? 'YEARLY' : 'MONTHLY',
      stripeSubscriptionId: sub.id,
      stripePriceId: item?.price.id ?? null,
      stripeCustomerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
      currentPeriodStart: item?.current_period_start
        ? new Date(item.current_period_start * 1000)
        : new Date(),
      currentPeriodEnd: live ? periodEnd : freePeriodEnd(),
      cancelAtPeriodEnd: sub.cancel_at_period_end
    }
  })
}
