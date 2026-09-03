/**
 * A customer-portal url for the signed-in device.
 *
 * Changing or cancelling a plan is Stripe's job. The app opens this in the
 * browser rather than rebuilding a billing UI it would have to keep correct.
 */
import { portalUrl } from '@/lib/billing'
import { fail, json, preflight, sessionFromRequest } from '@/lib/gateway'
import { stripeConfigured } from '@/lib/stripe'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  if (!stripeConfigured()) return fail('Billing is not configured on this deployment.', 503)

  const session = await sessionFromRequest(req)
  if (!session) return fail('This device is signed out.', 401)

  try {
    const url = await portalUrl(session.organizationId, '/workspace/billing')
    if (!url) return fail('This account has no billing history yet.', 409)
    return json({ ok: true, url })
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not open the billing portal.', 502)
  }
}
