/**
 * Device authorization, step 2: the poll.
 *
 * 428 means "still waiting for the browser" and is the desktop app's signal to
 * keep polling. Anything else is terminal, so the app stops and reports it.
 *
 * A code is CLAIMED on first exchange, so a code captured in transit cannot be
 * replayed into a second session.
 */
import { prisma } from '@/lib/db'
import { activateDevice, fail, json, preflight } from '@/lib/gateway'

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

  const deviceCode = String(body.deviceCode ?? '').trim()
  if (!deviceCode) return fail('deviceCode is required.')

  const grant = await prisma.deviceCode.findUnique({ where: { deviceCode } })
  if (!grant) return fail('That sign-in request is no longer valid. Start again from the app.', 404)

  if (grant.expiresAt < new Date()) {
    await prisma.deviceCode.delete({ where: { id: grant.id } }).catch(() => undefined)
    return fail('The sign-in code expired. Start again from the app.', 410)
  }

  if (grant.status === 'DENIED') {
    return fail('That sign-in was declined.', 403)
  }

  if (grant.status === 'CLAIMED') {
    // Already exchanged. Treated as terminal rather than reissuing, so a
    // captured code cannot be turned into a second live session.
    return fail('That code has already been used. Start again from the app.', 409)
  }

  if (grant.status !== 'APPROVED' || !grant.userId || !grant.organizationId) {
    return json({ ok: false, error: 'authorization_pending' }, 428)
  }

  /*
   * Claim the code BEFORE issuing anything.
   *
   * The update is conditional on the row still being APPROVED, so two
   * simultaneous polls cannot both proceed — the loser sees zero rows changed
   * and is told the code is spent. Burning it first also means a crash midway
   * leaves a dead code rather than a reusable one, which is the safe direction
   * to fail in: the operator starts sign-in again.
   */
  const claimed = await prisma.deviceCode.updateMany({
    where: { id: grant.id, status: 'APPROVED' },
    data: { status: 'CLAIMED' }
  })
  if (claimed.count === 0) return fail('That code has already been used. Start again from the app.', 409)

  const result = await activateDevice({
    organizationId: grant.organizationId,
    userId: grant.userId,
    installId: grant.installId,
    deviceName: grant.deviceName,
    platform: grant.platform ?? 'WINDOWS',
    appVersion: grant.appVersion ?? ''
  })

  if ('error' in result) {
    await prisma.deviceCode.update({ where: { id: grant.id }, data: { status: 'DENIED' } })
    return fail(result.error, 409)
  }

  return json({ ok: true, refreshToken: result.refreshToken, deviceId: result.deviceId })
}
