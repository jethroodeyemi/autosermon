/**
 * Checkout for the signed-in workspace user.
 *
 * Separate from /api/v1/billing/checkout, which the desktop app calls with a
 * device token. Same helper underneath, so there is one description of how a
 * church starts paying — only the credential differs.
 */
import { billingMessage, billingStatus, checkoutUrl, CHECKOUT_FAILED, PAYMENTS_OFF } from '@/lib/billing'
import { currentUser } from '@/lib/auth'
import { CONTACT_EMAIL } from '@/lib/contact'
import { prisma } from '@/lib/db'
import { isBillingPeriod, stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

export async function POST(req: Request): Promise<Response> {
  if (!stripeConfigured()) {
    return Response.json({ ok: false, error: PAYMENTS_OFF }, { status: 503 })
  }
  const user = await currentUser()
  if (!user) return Response.json({ ok: false, error: 'You are signed out. Sign in again.' }, { status: 401 })

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return Response.json({ ok: false, error: 'Expected a JSON body.' }, { status: 400 })
  }

  // Checked against the catalogue in checkoutUrl: unknown, switched off and quoted tiers answer 400 there.
  const plan = String(body.plan ?? '').trim()

  /*
   * The billing period is the caller's choice, and it must be honoured.
   * Defaulting to monthly on an unrecognised value is deliberate: it is the
   * cheaper of the two, so a malformed request can never over-charge.
   */
  const period = isBillingPeriod(body.period) ? body.period : 'monthly'

  const membership = await prisma.membership.findFirst({
    where: { userId: user.id },
    include: { organization: true }
  })
  if (!membership) {
    return Response.json(
      { ok: false, error: `This account has no workspace. Email ${CONTACT_EMAIL} for help.` },
      { status: 403 }
    )
  }

  try {
    const url = await checkoutUrl({
      organizationId: membership.organizationId,
      email: user.email,
      orgName: membership.organization.name,
      plan,
      period,
      successPath: '/workspace/billing?checkout=done',
      cancelPath: '/workspace/billing?checkout=cancelled'
    })
    return Response.json({ ok: true, url })
  } catch (err) {
    // Stripe's own wording and a missing price are for the log, not the page.
    return Response.json({ ok: false, error: billingMessage(err, CHECKOUT_FAILED) }, { status: billingStatus(err) })
  }
}
