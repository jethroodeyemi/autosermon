/**
 * Buying a translation from the workspace, with the signed-in person's session.
 *
 * The same helper as /api/v1/bibles/checkout, which the desktop calls with a
 * device token; only the credential differs. Any member of the church may
 * buy for it, as with a plan.
 */
import { bibleCheckout, bibleId, BIBLE_REFUSE } from '@/lib/bibles'
import { currentUser } from '@/lib/auth'
import { billingMessage, CHECKOUT_FAILED, PAYMENTS_OFF } from '@/lib/billing'
import { prisma } from '@/lib/db'
import { CONTACT_EMAIL } from '@/lib/plans'
import { stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
  const id = bibleId(body.id)
  if (!id) {
    const r = BIBLE_REFUSE.unknown
    return Response.json({ ok: false, error: r.error, code: r.code }, { status: r.status })
  }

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
    const result = await bibleCheckout({
      organizationId: membership.organizationId,
      orgName: membership.organization.name,
      email: user.email,
      productId: id,
      userId: user.id,
      successPath: `/workspace/bibles?checkout=done&id=${id}`,
      cancelPath: `/workspace/bibles?checkout=cancelled&id=${id}`
    })
    if (!result.ok) {
      const r = result.refusal
      return Response.json({ ok: false, error: r.error, code: r.code }, { status: r.status })
    }
    return Response.json({ ok: true, url: result.url })
  } catch (err) {
    return Response.json({ ok: false, error: billingMessage(err, CHECKOUT_FAILED) }, { status: 502 })
  }
}
