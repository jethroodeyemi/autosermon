/**
 * The webhook is the only thing allowed to grant a paid plan, so it is the one
 * place where a signature check must be exactly right.
 *
 * These run against the live dev server and a real Stripe test account, but
 * the events are constructed and signed here rather than paid for: what is
 * under test is attribution and the signature gate, not Stripe's checkout.
 */
import { createHmac } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { describe, expect, it } from 'vitest'

const BASE = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const SECRET = process.env.STRIPE_WEBHOOK_SECRET ?? ''
const prisma = new PrismaClient()

const up: boolean = await fetch(`${BASE}/`)
  .then((r) => r.ok)
  .catch(() => false)

/** Stripe signs `<timestamp>.<body>` with the endpoint secret. */
const sign = (body: string, secret: string, at: number): string =>
  `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`

const post = async (body: string, header: string | null): Promise<Response> =>
  fetch(`${BASE}/api/webhooks/stripe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(header ? { 'stripe-signature': header } : {}) },
    body
  })

describe.skipIf(!up)('stripe webhook', () => {
  it('refuses an unsigned event', async () => {
    const res = await post(JSON.stringify({ type: 'customer.subscription.updated' }), null)
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  })

  it.skipIf(!SECRET)('refuses a wrongly-signed event', async () => {
    const body = JSON.stringify({ id: 'evt_x', type: 'customer.subscription.updated' })
    const at = Math.floor(Date.now() / 1000)
    const res = await post(body, sign(body, 'whsec_not_the_real_secret', at))
    expect(res.status).toBe(400)
    const json = (await res.json()) as { error?: string }
    expect(json.error ?? '').toMatch(/signature/i)
  })

  it.skipIf(!SECRET)('grants and then removes a plan, attributing by organization', async () => {
    const org = await prisma.organization.findFirst({ include: { subscription: true } })
    expect(org, 'a seeded organization is needed').toBeTruthy()
    // Everything the handler writes has to go back, not just the plan: a
    // leftover fake customer id would be handed to Stripe on the next real
    // checkout and rejected as nonexistent.
    const before = {
      plan: org!.subscription!.plan,
      customer: org!.subscription!.stripeCustomerId,
      subscription: org!.subscription!.stripeSubscriptionId,
      price: org!.subscription!.stripePriceId
    }

    const send = async (status: string, plan: string): Promise<number> => {
      const body = JSON.stringify({
        id: `evt_${status}`,
        type: 'customer.subscription.updated',
        data: {
          object: {
            id: 'sub_test_autosermon',
            status,
            customer: 'cus_test_autosermon',
            cancel_at_period_end: false,
            metadata: { organizationId: org!.id },
            items: {
              data: [
                {
                  current_period_start: Math.floor(Date.now() / 1000),
                  current_period_end: Math.floor(Date.now() / 1000) + 2_592_000,
                  price: { id: 'price_test', metadata: { autosermon_plan: plan }, lookup_key: null }
                }
              ]
            }
          }
        }
      })
      const at = Math.floor(Date.now() / 1000)
      return (await post(body, sign(body, SECRET, at))).status
    }

    expect(await send('active', 'pro')).toBe(200)
    const paid = await prisma.subscription.findUnique({ where: { organizationId: org!.id } })
    expect(paid?.plan).toBe('PRO')
    expect(paid?.stripeSubscriptionId).toBe('sub_test_autosermon')

    // A cancelled subscription must drop the church back to Free rather than
    // leaving a paid plan in force.
    expect(await send('canceled', 'pro')).toBe(200)
    const after = await prisma.subscription.findUnique({ where: { organizationId: org!.id } })
    expect(after?.plan).toBe('FREE')

    await prisma.subscription.update({
      where: { organizationId: org!.id },
      data: {
        plan: before.plan,
        stripeCustomerId: before.customer,
        stripeSubscriptionId: before.subscription,
        stripePriceId: before.price
      }
    })
  })

  it.skipIf(!SECRET)('ignores an event for a subscription this church is not on', async () => {
    /*
     * The bug this guards: every event was mirrored onto the org row whatever
     * subscription it named. A church that had ended an old subscription — or
     * had two, which checkout used to make possible — could be dropped to FREE
     * mid-month by a `customer.subscription.deleted` for the one that no
     * longer mattered.
     */
    const org = await prisma.organization.findFirst({ include: { subscription: true } })
    expect(org, 'a seeded organization is needed').toBeTruthy()
    const before = {
      plan: org!.subscription!.plan,
      customer: org!.subscription!.stripeCustomerId,
      subscription: org!.subscription!.stripeSubscriptionId,
      price: org!.subscription!.stripePriceId
    }

    const event = (id: string, type: string, status: string, plan: string): string =>
      JSON.stringify({
        id: `evt_${id}_${status}`,
        type,
        data: {
          object: {
            id,
            status,
            customer: 'cus_test_autosermon',
            cancel_at_period_end: false,
            metadata: { organizationId: org!.id },
            items: {
              data: [
                {
                  current_period_start: Math.floor(Date.now() / 1000),
                  current_period_end: Math.floor(Date.now() / 1000) + 2_592_000,
                  price: { id: 'price_test', metadata: { autosermon_plan: plan }, lookup_key: null }
                }
              ]
            }
          }
        }
      })

    const send = async (body: string): Promise<number> => {
      const at = Math.floor(Date.now() / 1000)
      return (await post(body, sign(body, SECRET, at))).status
    }

    try {
      // The church is on this one.
      expect(await send(event('sub_the_real_one', 'customer.subscription.updated', 'active', 'pro'))).toBe(200)
      const paid = await prisma.subscription.findUnique({ where: { organizationId: org!.id } })
      expect(paid?.plan).toBe('PRO')
      expect(paid?.stripeSubscriptionId).toBe('sub_the_real_one')

      // A cancellation arrives for a DIFFERENT subscription. It must not land.
      expect(await send(event('sub_some_old_one', 'customer.subscription.deleted', 'canceled', 'pro'))).toBe(200)
      const after = await prisma.subscription.findUnique({ where: { organizationId: org!.id } })
      expect(after?.plan, 'a stale subscription must not cancel the live one').toBe('PRO')
      expect(after?.stripeSubscriptionId).toBe('sub_the_real_one')

      // The one it IS on still governs.
      expect(await send(event('sub_the_real_one', 'customer.subscription.deleted', 'canceled', 'pro'))).toBe(200)
      const ended = await prisma.subscription.findUnique({ where: { organizationId: org!.id } })
      expect(ended?.plan, 'the live subscription ending does take effect').toBe('FREE')
    } finally {
      await prisma.subscription.update({
        where: { organizationId: org!.id },
        data: {
          plan: before.plan,
          stripeCustomerId: before.customer,
          stripeSubscriptionId: before.subscription,
          stripePriceId: before.price
        }
      })
    }
  })
})
