/**
 * Starts a checkout for the signed-in device.
 *
 * The desktop app cannot open a payment page itself — it has no session cookie
 * and should never hold card details — so it asks for a url here and opens it
 * in the operator's browser. The device token is the only credential; the plan
 * is the only input, and it is checked against the plans that actually exist.
 */
import { checkoutUrl } from '@/lib/billing'
import { prisma } from '@/lib/db'
import { fail, json, preflight, sessionFromRequest } from '@/lib/gateway'
import { isBillingPeriod, isPaidPlan, stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  if (!stripeConfigured()) return fail('Billing is not configured on this deployment.', 503)

  const session = await sessionFromRequest(req)
  if (!session) return fail('This device is signed out.', 401)

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }

  const plan = String(body.plan ?? '').trim()
  if (!isPaidPlan(plan)) return fail('That plan cannot be bought.')

  /*
   * The billing period is the caller's choice, and it must be honoured.
   * Defaulting to monthly on an unrecognised value is deliberate: it is the
   * cheaper of the two, so a malformed request can never over-charge.
   */
  const period = isBillingPeriod(body.period) ? body.period : 'monthly'

  const [user, org] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.userId } }),
    prisma.organization.findUnique({ where: { id: session.organizationId } })
  ])
  if (!user || !org) return fail('That account is no longer available.', 404)

  try {
    const url = await checkoutUrl({
      organizationId: org.id,
      email: user.email,
      orgName: org.name,
      plan,
      period,
      // Landing in the workspace is the honest destination: the app learns
      // about the new plan from its own next sync, not from this redirect.
      successPath: '/workspace?checkout=done',
      cancelPath: '/workspace?checkout=cancelled'
    })
    return json({ ok: true, url })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not start checkout.'
    return fail(message, 502)
  }
}
