/**
 * Signs a device out from the workspace.
 *
 * Revoking the device and its sessions together is what makes "Sign out" mean
 * something: the machine's next token refresh fails, so it stops consuming the
 * account's allowance rather than running until its access token expires.
 */
import { currentUser } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { CONTACT_EMAIL } from '@/lib/plans'

export const runtime = 'nodejs'

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const user = await currentUser()
  if (!user) return Response.json({ ok: false, error: 'You are signed out. Sign in again.' }, { status: 401 })

  const { id } = await params
  const membership = await prisma.membership.findFirst({ where: { userId: user.id } })
  if (!membership) {
    return Response.json(
      { ok: false, error: `This account has no workspace. Email ${CONTACT_EMAIL} for help.` },
      { status: 403 }
    )
  }

  // Scoped to the caller's own organization: an id from another account must
  // not be revocable just because it was guessed.
  const device = await prisma.device.findFirst({
    where: { id, organizationId: membership.organizationId }
  })
  if (!device) return Response.json({ ok: false, error: 'That device is not in your workspace.' }, { status: 404 })

  const now = new Date()
  await prisma.$transaction([
    prisma.device.update({ where: { id: device.id }, data: { revokedAt: now } }),
    prisma.deviceSession.updateMany({
      where: { deviceId: device.id, revokedAt: null },
      data: { revokedAt: now }
    })
  ])

  return Response.json({ ok: true })
}
