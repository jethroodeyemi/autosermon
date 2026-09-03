/** The Stripe customer portal for the signed-in workspace user. */
import { portalUrl } from '@/lib/billing'
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

export async function POST(): Promise<Response> {
  if (!stripeConfigured()) {
    return Response.json({ ok: false, error: 'Billing is not configured.' }, { status: 503 })
  }
  const user = await currentUser()
  if (!user) return Response.json({ ok: false, error: 'Sign in first.' }, { status: 401 })

  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) return Response.json({ ok: false, error: 'No workspace.' }, { status: 403 })

  try {
    const url = await portalUrl(membership.organizationId, '/workspace/billing')
    if (!url) return Response.json({ ok: false, error: 'No billing history yet.' }, { status: 409 })
    return Response.json({ ok: true, url })
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Could not open the portal.' },
      { status: 502 }
    )
  }
}
