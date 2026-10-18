/**
 * The tiers on offer, for the desktop app's plan lists: first-run setup,
 * Settings → Account, and every "upgrade to …".
 *
 * Public: no account is needed to see what is for sale, and nothing here is
 * one church's. So, unlike the rest of the gateway, a cache may keep it for a
 * minute. Only tiers switched on are listed; a church on one that has been
 * switched off reads its own tier from /api/v1/me (`planDetail`).
 *
 * `version` changes whenever the list does. /api/v1/me carries the same value
 * as `catalogVersion`, so a signed-in app knows when to ask again.
 */
import { json, preflight } from '@/lib/gateway'
import { planCatalog } from '@/lib/plan-catalog'
import { publicPlan } from '@/lib/plans'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(): Response {
  return preflight()
}

export async function GET(): Promise<Response> {
  const catalog = await planCatalog()
  return json(
    { ok: true, version: catalog.version, plans: catalog.offered().map(publicPlan) },
    200,
    'public, max-age=60'
  )
}
