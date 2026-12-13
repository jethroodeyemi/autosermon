/**
 * The desktop app's error report, from a copy whose operator turned it on.
 *
 * No auth, like the check-in: a copy without an account has nothing to sign
 * with. lib/error-reports.ts says exactly what is kept. A copy's reports
 * closer together than half an hour are not taken.
 */
import { prisma } from '@/lib/db'
import { fail, json, preflight } from '@/lib/gateway'
import { ERROR_RETENTION_DAYS, REPORT_GAP_MS, readErrorReport } from '@/lib/error-reports'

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
  const report = readErrorReport(body)
  if ('error' in report) return fail(report.error)

  const now = new Date()
  const last = await prisma.errorReport.findFirst({
    where: { installId: report.installId },
    orderBy: { receivedAt: 'desc' },
    select: { receivedAt: true }
  })
  // Answered as taken, so the app forgets them rather than sending them again sooner.
  if (last && now.getTime() - last.receivedAt.getTime() < REPORT_GAP_MS) return json({ ok: true, kept: 0 })

  await prisma.errorReport.createMany({
    data: report.errors.map((e) => ({
      installId: report.installId,
      appVersion: report.appVersion,
      platform: report.platform,
      arch: report.arch,
      source: report.source,
      where: e.where,
      message: e.message,
      stack: e.stack,
      count: e.count,
      firstAt: e.firstAt,
      lastAt: e.lastAt,
      receivedAt: now
    }))
  })

  // Housekeeping on the way past, now and then: reports older than the notice says are kept go.
  if (Math.random() < 0.02) {
    const cutoff = new Date(now.getTime() - ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    await prisma.errorReport.deleteMany({ where: { receivedAt: { lt: cutoff } } }).catch(() => undefined)
  }

  return json({ ok: true, kept: report.errors.length })
}
