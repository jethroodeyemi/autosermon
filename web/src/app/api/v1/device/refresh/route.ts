/**
 * Exchanges a refresh token for a short-lived access token.
 *
 * 401 here is what tells the desktop app to sign out: a revoked device must
 * stop working, and only a definitive rejection should discard a session — a
 * flaky network must not.
 */
import { prisma } from '@/lib/db'
import { fail, issueAccess, json, preflight, sha256 } from '@/lib/gateway'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return fail('Expected a JSON body.')
  }

  const refreshToken = String(body.refreshToken ?? '').trim()
  if (!refreshToken) return fail('refreshToken is required.', 401)

  const session = await prisma.deviceSession.findUnique({
    where: { hashedToken: sha256(refreshToken) }
  })

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    return fail('This device is signed out.', 401)
  }

  const device = await prisma.device.findUnique({ where: { id: session.deviceId } })
  if (!device || device.revokedAt) {
    return fail('This device was signed out from the workspace.', 401)
  }

  // The version the app is on now (sent since 1.0.11), so the device list follows its updates.
  const appVersion = typeof body.appVersion === 'string' ? body.appVersion.trim() : ''
  const versioned = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:[-+][0-9A-Za-z.-]{1,40})?$/.test(appVersion)
  await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date(), ...(versioned ? { appVersion } : {}) } })
  const access = await issueAccess(session.id)
  return json({ ok: true, accessToken: access.token, expiresIn: access.expiresIn })
}
