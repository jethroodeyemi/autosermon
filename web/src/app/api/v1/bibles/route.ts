/**
 * The Bible store's catalogue, for the desktop's translations window.
 *
 * Public: anyone may see what is listed, by whom, and what is on sale at what
 * price. With a device token each entry also says what the church holds —
 * `licence` owned, refunded, revoked or none — which is what the app's daily
 * revalidation reads. Storage keys and hashes never leave the server.
 */
import { catalogue } from '@/lib/bibles'
import { json, preflight, sessionFromRequest } from '@/lib/gateway'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(): Response {
  return preflight()
}

export async function GET(req: Request): Promise<Response> {
  /*
   * A token that does not verify is answered as signed out, not refused: the
   * public list is still true, and the app treats a missing `licence` as
   * "unknown", never as "refunded".
   */
  const session = await sessionFromRequest(req)
  const translations = await catalogue(session?.organizationId)
  return json({ ok: true, signedIn: Boolean(session), translations })
}
