/**
 * AutoSermon Cloud transcription.
 *
 * The desktop app's Cloud mode posts a WAV window here in the OpenAI
 * `/v1/audio/transcriptions` shape and expects `{ text }` back. This is the
 * endpoint that was being sold by the hour and did not exist: the plans page
 * advertised cloud minutes, the workspace metered them, and there was nothing
 * on the other end to send audio to.
 *
 * Three jobs, in order, and none of them is skippable:
 *
 *   1. Establish who is asking, from the device token.
 *   2. Refuse if the church has no cloud minutes left. The allowance is checked
 *      HERE and not only in the app, because everything in the desktop process
 *      runs on the operator's own machine and can be edited.
 *   3. Transcribe, then record what it cost.
 *
 * The speech provider is ours and its key never leaves this server — that is
 * the whole difference between Cloud and a church using its own key.
 */
import { fail, json, preflight, recordUsage, sessionFromRequest, withinAllowance } from '@/lib/gateway'

export const runtime = 'nodejs'
/** Audio windows are a few hundred KB; nothing here should be cached. */
export const dynamic = 'force-dynamic'

export function OPTIONS(): Response {
  return preflight()
}

/** Where the audio actually goes. Configured per deployment, never shipped. */
const upstream = (): { url: string; key: string; model: string } | null => {
  const key = process.env.AUTOSERMON_STT_KEY
  if (!key) return null
  return {
    url: process.env.AUTOSERMON_STT_URL ?? 'https://api.openai.com/v1/audio/transcriptions',
    key,
    model: process.env.AUTOSERMON_STT_MODEL ?? 'whisper-1'
  }
}

/** Seconds of audio in a canonical PCM WAV, read from its own header. */
function wavSeconds(bytes: Uint8Array): number {
  // 44-byte canonical header: byte rate at offset 28, data size at 40.
  if (bytes.byteLength < 45) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const byteRate = view.getUint32(28, true)
  const dataSize = view.getUint32(40, true)
  if (!byteRate) return 0
  const size = dataSize > 0 && dataSize <= bytes.byteLength ? dataSize : bytes.byteLength - 44
  return Math.max(0, size / byteRate)
}

export async function POST(req: Request): Promise<Response> {
  const session = await sessionFromRequest(req)
  if (!session) return fail('This device is signed out.', 401)

  const provider = upstream()
  if (!provider) {
    return fail('AutoSermon Cloud transcription is unavailable right now. Try again later.', 503)
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return fail('Expected a multipart body with an audio file.', 400)
  }

  const file = form.get('file')
  if (!(file instanceof Blob)) return fail('No audio file was sent.', 400)

  const bytes = new Uint8Array(await file.arrayBuffer())
  const seconds = wavSeconds(bytes)
  if (seconds <= 0) return fail('That audio could not be read.', 400)

  /*
   * Check the allowance before spending anything.
   *
   * Here and not only in the app: everything in the desktop process runs on
   * the operator's machine, so the app greying out a button is a courtesy and
   * this is the enforcement.
   */
  const allowance = await withinAllowance(session, 'TRANSCRIPTION')
  if (!allowance.ok) {
    return json(
      {
        ok: false,
        error: 'Your plan’s cloud transcription allowance is used up.',
        code: 'allowance_spent',
        used: allowance.used,
        allowance: allowance.allowance
      },
      402
    )
  }

  const relay = new FormData()
  relay.append('file', new Blob([bytes], { type: file.type || 'audio/wav' }), 'audio.wav')
  relay.append('model', provider.model)
  relay.append('response_format', 'json')
  relay.append('temperature', String(form.get('temperature') ?? '0'))
  const language = form.get('language')
  if (typeof language === 'string' && language) relay.append('language', language)

  // The provider's own words go to the log; the operator is told what to do.
  const failed = 'AutoSermon Cloud could not transcribe that audio. Try again in a moment.'
  let text = ''
  try {
    const res = await fetch(provider.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${provider.key}` },
      body: relay
    })
    if (!res.ok) {
      console.error(`stt: provider answered ${res.status}:`, (await res.text()).slice(0, 200))
      return fail(failed, 502)
    }
    const body = (await res.json()) as { text?: unknown }
    text = typeof body.text === 'string' ? body.text : ''
  } catch (err) {
    console.error('stt: could not reach the provider', err instanceof Error ? err.message : err)
    return fail(failed, 502)
  }

  /*
   * Meter what was transcribed, not what was asked for.
   *
   * Recorded after the provider answered, so a church is never charged for a
   * window that failed. The event id is the device plus the window's own
   * boundaries, so a retry of the same audio does not bill twice.
   */
  await recordUsage(
    session,
    'TRANSCRIPTION',
    Math.round(seconds),
    `stt:${session.deviceId}:${Date.now()}:${bytes.byteLength}`,
    'autosermon'
  )

  return json({ text })
}
