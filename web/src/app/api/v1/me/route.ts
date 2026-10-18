/**
 * The entitlement snapshot the desktop app mirrors, and the point where it
 * hands over anything it metered locally while offline.
 *
 * POST rather than GET because it carries that usage report.
 *
 * `email`, `plan`, `active` and `usage` are what 1.0.7 reads, and keep their
 * shape: `plan` is still free, standard, pro or scale. Later apps also read
 * `planDetail`, the definition of that plan even after its tier stops being
 * offered, and `catalogVersion`, which tells them to fetch /api/v1/plans again.
 */
import { entitlements, fail, json, preflight, recordUsage, sessionFromRequest } from '@/lib/gateway'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

type Reported = { credits: number; minutes: number; reportId: string | null }

async function snapshot(req: Request, reported: Reported | null): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return fail('This device is signed out.', 401)

  if (reported) {
    /*
     * The device names its own report, and keeps that name until we accept it.
     *
     * This key used to be derived here from the device and the hour, which made
     * every report after the first in any hour look like a retry and be
     * dropped. The app syncs on a timer and again whenever its window regains
     * focus — many reports an hour — and it clears its counter the moment this
     * answers 200, so the usage was gone for good.
     *
     * A client that sends no id falls back to a key built from the hour AND the
     * amounts. An identical resend within the hour still dedupes, which is the
     * retry it is meant to catch, while a genuinely different report is charged
     * rather than swallowed.
     */
    const stamp = new Date().toISOString().slice(0, 13)
    const key = reported.reportId
      ? `report:${session.deviceId}:${reported.reportId}`
      : `offline:${session.deviceId}:${stamp}:${reported.credits}:${reported.minutes}`
    if (reported.credits > 0) {
      await recordUsage(session, 'AI_CREDIT', reported.credits, `${key}:credits`)
    }
    if (reported.minutes > 0) {
      await recordUsage(session, 'TRANSCRIPTION', reported.minutes * 60, `${key}:minutes`)
    }
  }

  return json(await entitlements(session))
}

export async function GET(req: Request): Promise<Response> {
  return snapshot(req, null)
}

export async function POST(req: Request): Promise<Response> {
  let reported: Reported | null = null
  try {
    const body = (await req.json()) as Record<string, unknown>
    const credits = Number(body.usedCredits ?? 0)
    const minutes = Number(body.usedMinutes ?? 0)
    if (Number.isFinite(credits) || Number.isFinite(minutes)) {
      // Bounded and pattern-checked: it becomes part of a stored key, and a
      // client-supplied string must not be trusted for its length or content.
      const raw = typeof body.reportId === 'string' ? body.reportId.trim() : ''
      const reportId = /^[A-Za-z0-9_-]{1,64}$/.test(raw) ? raw : null
      reported = { credits: Math.max(0, credits || 0), minutes: Math.max(0, minutes || 0), reportId }
    }
  } catch {
    // No body is fine: this doubles as a plain snapshot read.
  }
  return snapshot(req, reported)
}
