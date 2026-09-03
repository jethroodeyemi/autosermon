/**
 * Signs a device out from the device's own side.
 *
 * Idempotent and never 500s: the desktop app clears its credentials locally
 * whatever this returns, so a failure here must not leave the operator stuck
 * in a half-signed-out state.
 */
import { prisma } from '@/lib/db'
import { json, preflight, sha256 } from '@/lib/gateway'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = (await req.json()) as Record<string, unknown>
    const refreshToken = String(body.refreshToken ?? '').trim()
    if (refreshToken) {
      await prisma.deviceSession.updateMany({
        where: { hashedToken: sha256(refreshToken), revokedAt: null },
        // Clearing the access token too leaves no usable-looking
        // credential on the row after a sign-out.
        data: { revokedAt: new Date(), accessHash: null, accessExpiresAt: null }
      })
    }
  } catch {
    // Nothing to revoke, or a malformed body. The device signs out regardless.
  }
  return json({ ok: true })
}
