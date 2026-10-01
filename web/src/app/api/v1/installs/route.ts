/**
 * The desktop app's daily anonymous check-in.
 *
 * Counts every copy in use, signed in or not (lib/installs.ts says exactly
 * what is read). No auth: a copy without an account has nothing to sign with,
 * and nothing here is worth forging beyond a row that says a copy exists.
 * Check-ins closer together than an hour are not counted twice.
 */
import { prisma } from '@/lib/db'
import { fail, json, preflight } from '@/lib/gateway'
import { CHECK_IN_GAP_MS, INSTALL_RETENTION_DAYS, countryOf, readCheckIn } from '@/lib/installs'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

export async function POST(req: Request): Promise<Response> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail('Expected a JSON body.')
  }
  const checkIn = readCheckIn(body)
  if ('error' in checkIn) return fail(checkIn.error)

  const now = new Date()
  const country = countryOf(req.headers)
  const facts = {
    appVersion: checkIn.appVersion,
    platform: checkIn.platform,
    arch: checkIn.arch,
    source: checkIn.source,
    channel: checkIn.channel,
    signedIn: checkIn.signedIn
  }

  const existing = await prisma.install.findUnique({ where: { id: checkIn.installId }, select: { lastSeenAt: true } })
  if (!existing) {
    await prisma.install.create({ data: { id: checkIn.installId, ...facts, country, firstSeenAt: now, lastSeenAt: now } })
  } else if (now.getTime() - existing.lastSeenAt.getTime() >= CHECK_IN_GAP_MS) {
    await prisma.install.update({
      where: { id: checkIn.installId },
      data: { ...facts, ...(country ? { country } : {}), lastSeenAt: now, checkIns: { increment: 1 } }
    })
  }

  // Housekeeping on the way past, now and then: copies silent for longer than the notice says are kept go.
  if (Math.random() < 0.01) {
    const cutoff = new Date(now.getTime() - INSTALL_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    await prisma.install.deleteMany({ where: { lastSeenAt: { lt: cutoff } } }).catch(() => undefined)
  }

  return json({ ok: true })
}
