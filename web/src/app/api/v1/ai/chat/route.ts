/**
 * AutoSermon Cloud AI.
 *
 * The desktop app's Cloud provider posts an OpenAI-shaped chat body here with
 * its device token and gets DigitalOcean's answer back, plus a note of what it
 * cost. In order, and none of it skippable:
 *
 *   1. Who is asking, from the device token.
 *   2. At most RATE_PER_MINUTE requests a minute from one device.
 *   3. Whether the account may spend: an active subscription, a device the
 *      plan covers, a feature the plan sells, and credits left this window.
 *      Checked HERE and not only in the app, because everything in the
 *      desktop process runs on the operator's machine and can be edited.
 *   4. The body rebuilt from the fields Cloud allows, on the model the server
 *      chooses, with a ceiling on the answer's length.
 *   5. DigitalOcean answers; the tokens it reports are charged as credits.
 *      A request that fails upstream is never charged.
 *
 * The model access key is the server's (DO_INFERENCE_KEY) and never leaves
 * it. Neither the request nor the answer is stored or logged.
 */
import { randomUUID } from 'node:crypto'
import { fail, json, preflight, recordUsage, sessionFromRequest } from '@/lib/gateway'
import {
  MAX_BODY_BYTES,
  REFUSE,
  buildUpstream,
  cloudAccess,
  complete,
  creditsFor,
  inferenceKey,
  rateLimit,
  rateLimited,
  type Refusal
} from '@/lib/ai'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function OPTIONS(): Response {
  return preflight()
}

const refuse = (r: Refusal): Response => {
  const res = json({ ok: false, error: r.error, code: r.code }, r.status)
  if (r.retryAfter) res.headers.set('retry-after', String(r.retryAfter))
  return res
}

export async function POST(req: Request): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return refuse(REFUSE.signedOut)

  const limited = rateLimit(session.deviceId)
  if (!limited.ok) return refuse(rateLimited(limited.retryAfter))

  const key = inferenceKey()
  if (!key) return refuse(REFUSE.unavailable)

  // Size first, from the header when there is one and the body regardless.
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) return refuse(REFUSE.tooLarge)
  let raw: string
  try {
    raw = await req.text()
  } catch {
    return refuse(REFUSE.unreadable)
  }
  if (raw.length > MAX_BODY_BYTES) return refuse(REFUSE.tooLarge)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return refuse(REFUSE.unreadable)
  }

  const built = buildUpstream(parsed)
  if (!built.ok) return refuse(built.refusal)

  const feature = req.headers.get('x-autosermon-feature')?.trim() || null
  const allowed = await cloudAccess(session, feature)
  if (!allowed.ok) return refuse(allowed.refusal)

  const result = await complete(key, built.upstream)
  if (!result.ok) return refuse(result.refusal)

  /*
   * Charged on what DigitalOcean says it processed, after it answered.
   *
   * A request that would take the window past its allowance is still answered
   * and charged in full: the check above refused it if nothing was left, and
   * cutting an answer off part-way would waste what was already spent.
   */
  const { answer } = result
  const credits = creditsFor({ prompt: answer.prompt, completion: answer.completion })
  const model = String(built.upstream.body.model)
  try {
    await recordUsage(session, 'AI_CREDIT', credits, `ai:${session.deviceId}:${randomUUID()}`, `do:${model}`)
  } catch (err) {
    // The answer is paid for either way; losing the charge beats losing the answer.
    console.error('ai: could not record usage', err instanceof Error ? err.message : err)
  }

  return json({
    ...answer.json,
    autosermon: {
      credits,
      used: allowed.access.used + credits,
      allowance: allowed.access.allowance
    }
  })
}

/** Anything but POST is a mistake, and says so in the gateway's shape. */
export function GET(): Response {
  return fail('Send a POST with a chat body.', 405)
}
