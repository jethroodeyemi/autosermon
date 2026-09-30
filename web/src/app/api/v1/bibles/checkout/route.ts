/**
 * Starts buying a translation for the church this computer is signed in to.
 *
 * Like the plan checkout beside it, the desktop never handles a card: it asks
 * for a Stripe Checkout url here, with its device token, and opens it in the
 * operator's browser. The purchase itself is recorded only by the Stripe
 * webhook; what the browser is redirected to afterwards proves nothing.
 */
import { BIBLE_REFUSE, bibleCheckout, bibleId, windowLimiter, type BibleRefusal } from '@/lib/bibles'
import { prisma } from '@/lib/db'
import { fail, json, preflight, sessionFromRequest } from '@/lib/gateway'
import { stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Checkouts one computer may start a minute; a person clicks Buy far less. */
const limit = windowLimiter(10)

const refuse = (r: BibleRefusal): Response => json({ ok: false, error: r.error, code: r.code }, r.status)

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  if (!stripeConfigured()) return fail('Billing is not configured on this deployment.', 503)

  const session = await sessionFromRequest(req)
  if (!session) return json({ ok: false, error: 'This device is signed out.', code: 'signed_out' }, 401)

  const wait = limit(session.deviceId)
  if (wait !== null) {
    const res = json({ ok: false, error: 'Too many checkouts from this computer; try again in a minute.', code: 'rate_limited' }, 429)
    res.headers.set('retry-after', String(wait))
    return res
  }

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }
  const id = bibleId(body.id)
  if (!id) return refuse(BIBLE_REFUSE.unknown)

  const [user, org] = await Promise.all([
    prisma.user.findUnique({ where: { id: session.userId } }),
    prisma.organization.findUnique({ where: { id: session.organizationId } })
  ])
  if (!user || !org) return fail('That account is no longer available.', 404)

  try {
    const result = await bibleCheckout({
      organizationId: org.id,
      orgName: org.name,
      email: user.email,
      productId: id,
      userId: user.id,
      successPath: `/workspace/bibles?checkout=done&id=${id}`,
      cancelPath: `/workspace/bibles?checkout=cancelled&id=${id}`
    })
    if (!result.ok) return refuse(result.refusal)
    return json({ ok: true, url: result.url })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Could not start checkout.'
    return fail(message, 502)
  }
}
