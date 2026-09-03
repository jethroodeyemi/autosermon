/**
 * The entitlement snapshot the desktop app mirrors, and the point where it
 * hands over anything it metered locally while offline.
 *
 * POST rather than GET because it carries that usage report.
 */
import { entitlements, fail, json, preflight, recordUsage, sessionFromRequest } from '@/lib/gateway'

export const runtime = 'nodejs'

export function OPTIONS(): Response {
  return preflight()
}

async function snapshot(req: Request, reported: { credits: number; minutes: number } | null): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return fail('Not signed in.', 401)

  if (reported) {
    // The device reports what it spent while it could not reach us. The id is
    // derived from the device and the window so a retry cannot double-charge.
    const stamp = new Date().toISOString().slice(0, 13)
    if (reported.credits > 0) {
      await recordUsage(session, 'AI_CREDIT', reported.credits, `offline:${session.deviceId}:credits:${stamp}`)
    }
    if (reported.minutes > 0) {
      await recordUsage(
        session,
        'TRANSCRIPTION',
        reported.minutes * 60,
        `offline:${session.deviceId}:minutes:${stamp}`
      )
    }
  }

  return json(await entitlements(session))
}

export async function GET(req: Request): Promise<Response> {
  return snapshot(req, null)
}

export async function POST(req: Request): Promise<Response> {
  let reported: { credits: number; minutes: number } | null = null
  try {
    const body = (await req.json()) as Record<string, unknown>
    const credits = Number(body.usedCredits ?? 0)
    const minutes = Number(body.usedMinutes ?? 0)
    if (Number.isFinite(credits) || Number.isFinite(minutes)) {
      reported = { credits: Math.max(0, credits || 0), minutes: Math.max(0, minutes || 0) }
    }
  } catch {
    // No body is fine: this doubles as a plain snapshot read.
  }
  return snapshot(req, reported)
}
