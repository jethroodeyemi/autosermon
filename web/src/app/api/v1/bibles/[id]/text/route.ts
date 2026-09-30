/**
 * A licensed translation's text, for a computer of a church that owns it.
 *
 * In order, none of it skippable:
 *   1. who is asking, from the device token;
 *   2. a few downloads a minute per computer at most;
 *   3. the church holds a paid licence for it (refunded or revoked is no);
 *   4. this computer has a place on the licence, or one is free (the device
 *      limit, when the publisher's terms set one);
 *   5. the bytes, streamed from private storage through a URL signed for a
 *      minute that never leaves this server.
 *
 * The response carries the SHA-256 the owner recorded at upload, and the app
 * refuses anything that does not match it.
 */
import { BIBLE_REFUSE, bibleId, claimInstall, licenceFor, windowLimiter, type BibleRefusal } from '@/lib/bibles'
import { prisma } from '@/lib/db'
import { json, preflight, sessionFromRequest } from '@/lib/gateway'
import { readPrivateObject } from '@/lib/spaces'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Downloads one computer may start a minute. An install is one. */
const limit = windowLimiter(6)

const refuse = (r: BibleRefusal): Response => json({ ok: false, error: r.error, code: r.code }, r.status)

export function OPTIONS(): Response {
  return preflight()
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return json({ ok: false, error: 'This device is signed out.', code: 'signed_out' }, 401)

  const wait = limit(session.deviceId)
  if (wait !== null) {
    const res = json({ ok: false, error: 'Too many downloads from this computer; try again in a minute.', code: 'rate_limited' }, 429)
    res.headers.set('retry-after', String(wait))
    return res
  }

  const id = bibleId((await params).id)
  const product = id ? await prisma.bibleProduct.findUnique({ where: { id } }) : null
  if (!product) return refuse(BIBLE_REFUSE.unknown)

  if ((await licenceFor(session.organizationId, product.id)) !== 'owned') return refuse(BIBLE_REFUSE.notOwned)
  if (!product.storageKey || !product.textSha256) return refuse(BIBLE_REFUSE.noText)

  const seat = await claimInstall(session.organizationId, product, session.deviceId)
  if (!seat.ok) return refuse(seat.refusal)

  const object = await readPrivateObject(product.storageKey)
  if (!object?.body) return refuse(BIBLE_REFUSE.noText)

  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-autosermon-sha256': product.textSha256,
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-autosermon-sha256'
  })
  const length = object.headers.get('content-length')
  if (length) headers.set('content-length', length)
  return new Response(object.body, { status: 200, headers })
}
