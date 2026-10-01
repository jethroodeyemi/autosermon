/**
 * Renames the calling device in the workspace's device list.
 *
 * Every device signed in as "This computer" once, the app's old default, so a
 * church with two machines saw two identical rows. The app now signs in under
 * the computer's own name and lets the operator change it in Settings →
 * Account; this is how a change made while signed in reaches the workspace.
 *
 * Authenticated by the device's own access token, and scoped to that device:
 * a device can rename itself and nothing else.
 */
import { prisma } from '@/lib/db'
import { fail, json, preflight, sessionFromRequest } from '@/lib/gateway'

export const runtime = 'nodejs'

/** The same bound device/authorize applies to a name at sign-in. */
const NAME_MAX = 80

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return fail('This device is signed out.', 401)

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }

  const name = String(body.name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
  if (!name) return fail('Enter a name for this device.')

  const updated = await prisma.device.updateMany({
    where: { id: session.deviceId, organizationId: session.organizationId, revokedAt: null },
    data: { name }
  })
  if (updated.count === 0) return fail('This device is no longer in your workspace.', 404)

  return json({ ok: true, name })
}
