/**
 * What one pass asks the resident whisper server for.
 *
 * Temperature fallback re-decodes a window the model is unsure of at rising
 * temperatures, sampling as it goes. The server is started with it off, and on
 * the s14 choir it ran anyway: two passes took 7.5 s each and came back as
 * different, partly invented words every time they were sent, while asking
 * for no fallback in the request brought the same bytes back in 1.9 s, the
 * same each time. So the request has to say so itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const { LocalServer } = await import('../../src/main/services/transcription/local-server')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a pass sent to the resident server', () => {
  it('asks for no temperature fallback in the request itself', async () => {
    let sent: FormData | null = null
    vi.stubGlobal('fetch', async (_url: string, init: { body: FormData }) => {
      sent = init.body
      return new Response(JSON.stringify({ text: '', segments: [] }), { status: 200 })
    })
    const server = new LocalServer({ binary: 'whisper-server', model: 'ggml-small.bin', threads: 4, language: 'en' })
    // As if it had started: only the address is needed to send a pass.
    ;(server as unknown as { url: string }).url = 'http://127.0.0.1:1'
    await server.transcribe(Buffer.alloc(44), { beamSize: 1 })

    expect(sent).not.toBeNull()
    const form = sent as unknown as FormData
    expect(form.get('temperature')).toBe('0')
    expect(form.get('temperature_inc')).toBe('0')
  })
})
