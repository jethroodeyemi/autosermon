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
import { PLANS, fromDbPlan } from '@/lib/plans'
import { REFRESH_TTL_MS, fail, json, preflight, randomToken, sha256 } from '@/lib/gateway'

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
    return fail('That code has already been used.', 409)
  }

  if (grant.status !== 'APPROVED' || !grant.userId || !grant.organizationId) {
    return json({ ok: false, error: 'authorization_pending' }, 428)
  }

  const organizationId = grant.organizationId
  const userId = grant.userId

  // Enforce the plan's device limit at the moment of activation. The desktop
  // app cannot be trusted to do this, and it is the point where an extra
  // device would start consuming the account's allowance.
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: { subscription: true }
  })
  const plan = fromDbPlan(org?.subscription?.plan ?? 'FREE')
  const limit = PLANS[plan].limits.devices

  const existing = await prisma.device.findUnique({
    where: { organizationId_installId: { organizationId, installId: grant.installId } }
  })

  if (!existing || existing.revokedAt) {
    const active = await prisma.device.count({ where: { organizationId, revokedAt: null } })
    if (active >= limit) {
      await prisma.deviceCode.update({ where: { id: grant.id }, data: { status: 'DENIED' } })
      return fail(
        `Your ${PLANS[plan].name} plan covers ${limit} device${limit === 1 ? '' : 's'}. Sign one out in the workspace, or upgrade.`,
        409
      )
    }
  }

  const device = await prisma.device.upsert({
    where: { organizationId_installId: { organizationId, installId: grant.installId } },
    update: {
      name: grant.deviceName,
      appVersion: grant.appVersion ?? '',
      lastSeenAt: new Date(),
      revokedAt: null
    },
    create: {
      organizationId,
      userId,
      installId: grant.installId,
      name: grant.deviceName,
      platform: grant.platform ?? 'WINDOWS',
      appVersion: grant.appVersion ?? ''
    }
  })

  const refreshToken = randomToken()
  await prisma.$transaction([
    prisma.deviceSession.create({
      data: {
        organizationId,
        userId,
        deviceId: device.id,
        hashedToken: sha256(refreshToken),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS)
      }
    }),
    prisma.deviceCode.update({ where: { id: grant.id }, data: { status: 'CLAIMED' } })
  ])

  return json({ ok: true, refreshToken, deviceId: device.id })
}
