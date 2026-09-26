/**
 * The beam whisper searches with.
 *
 * `transcription.beamSize` lives in the settings file only. The driver and the
 * speed check both read it through one function, so the speed check times the
 * model the way the driver runs it, and a pass sends it to the resident server.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ safeStorage: {}, app: { getPath: () => '' } }))
const { beamSizeFor } = await import('../../src/main/services/transcription/modes')
const { LocalServer } = await import('../../src/main/services/transcription/local-server')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('beamSizeFor', () => {
  it('is the setting, between one and eight', () => {
    expect(beamSizeFor({ transcription: { beamSize: 1 } })).toBe(1)
    expect(beamSizeFor({ transcription: { beamSize: 3 } })).toBe(3)
    expect(beamSizeFor({ transcription: { beamSize: 40 } })).toBe(8)
    expect(beamSizeFor({ transcription: { beamSize: -2 } })).toBe(1)
  })

  it('is five when the file has none', () => {
    expect(beamSizeFor({ transcription: {} })).toBe(5)
  })
})

describe('a pass to the resident server', () => {
  it('asks for the beam the settings name', async () => {
    let sent: FormData | null = null
    vi.stubGlobal('fetch', async (_url: string, init: { body: FormData }) => {
      sent = init.body
      return new Response(JSON.stringify({ text: '', segments: [] }), { status: 200 })
    })
    const server = new LocalServer({ binary: 'whisper-server', model: 'ggml-small.bin', threads: 4, language: 'en' })
    ;(server as unknown as { url: string }).url = 'http://127.0.0.1:1'
    await server.transcribe(Buffer.alloc(44), { beamSize: beamSizeFor({ transcription: { beamSize: 3 } }) })
    expect((sent as unknown as FormData).get('beam_size')).toBe('3')
  })
})
