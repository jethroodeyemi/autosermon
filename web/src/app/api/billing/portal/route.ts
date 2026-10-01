/** The Stripe customer portal for the signed-in workspace user. */
import { billingMessage, BILLING_FAILED, PAYMENTS_OFF, portalUrl } from '@/lib/billing'
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { CONTACT_EMAIL } from '@/lib/plans'
import { stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

export async function POST(): Promise<Response> {
  if (!stripeConfigured()) {
    return Response.json({ ok: false, error: PAYMENTS_OFF }, { status: 503 })
  }
  const user = await currentUser()
  if (!user) return Response.json({ ok: false, error: 'You are signed out. Sign in again.' }, { status: 401 })

  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) {
    return Response.json(
      { ok: false, error: `This account has no workspace. Email ${CONTACT_EMAIL} for help.` },
      { status: 403 }
    )
  }

  try {
    const url = await portalUrl(membership.organizationId, '/workspace/billing')
    if (!url) {
      return Response.json({ ok: false, error: 'No billing history yet. Choose a paid plan first.' }, { status: 409 })
    }
    return Response.json({ ok: true, url })
  } catch (err) {
    return Response.json({ ok: false, error: billingMessage(err, BILLING_FAILED) }, { status: 502 })
  }
}
