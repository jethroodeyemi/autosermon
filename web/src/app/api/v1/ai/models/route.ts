/**
 * The model list the desktop app's Cloud provider shows, and its connection
 * test.
 *
 * One entry: the model behind it is chosen server-side (lib/ai.ts) and can
 * change without the app knowing. `vision` tells the app it may send the
 * schedule photo reader here. Answering also proves the device token works,
 * which is what Test in Settings → AI providers is for.
 */
import { entitlements, fail, json, preflight, sessionFromRequest } from '@/lib/gateway'
import { CLOUD_MODEL_ID, inferenceKey } from '@/lib/ai'
import { PLANS } from '@/lib/plans'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(): Response {
  return preflight()
}

export async function GET(req: Request): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return fail('Sign in again to use AutoSermon Cloud.', 401)
  if (!inferenceKey()) {
    return fail('AutoSermon Cloud AI is unavailable right now; try again later or add an AI provider key.', 503)
  }

  const ent = await entitlements(session)
  return json({
    object: 'list',
    data: [{ id: CLOUD_MODEL_ID, object: 'model', name: 'AutoSermon Cloud', owned_by: 'autosermon', vision: true }],
    autosermon: { used: ent.usage.credits, allowance: PLANS[ent.plan].limits.aiCredits }
  })
}
