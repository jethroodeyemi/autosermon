/**
 * Google Gemini as a transcription provider.
 *
 * It was missing from the list for a structural reason rather than an
 * oversight: the other hosted recognisers are either an OpenAI-shaped
 * multipart POST to `/audio/transcriptions` or a streaming socket, and Gemini
 * transcribes through its ordinary `generateContent` call with the audio as an
 * inline part. That needed a driver of its own, so this checks the request it
 * actually sends as well as the words that come back.
 *
 * It is also a general model rather than a recogniser, so it can answer *about*
 * the audio instead of transcribing it. Those replies must never reach the
 * transcript, where the verse detector would treat them as preaching.
 */
import { expect, test, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { TranscriptLine } from '../../src/shared/types'

let h: Harness
let server: Server
let base: string

interface Seen {
  url: string
  model: string
  mimeType: string
  audioBytes: number
  promptText: string
}

const seen: Seen[] = []
/** What the fake model answers with next. */
let reply = 'and the word was made flesh'
let status = 200

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const parsed = ((): Record<string, unknown> => {
        try {
          return JSON.parse(body) as Record<string, unknown>
        } catch {
          return {}
        }
      })()
      const contents = Array.isArray(parsed.contents) ? parsed.contents : []
      const parts =
        contents[0] && Array.isArray((contents[0] as { parts?: unknown[] }).parts)
          ? ((contents[0] as { parts: unknown[] }).parts as Array<Record<string, never>>)
          : []
      const inline = parts
        .map((p) => (p as unknown as { inlineData?: { mimeType?: string; data?: string } }).inlineData)
        .find(Boolean)
      const promptPart = parts.map((p) => (p as unknown as { text?: string }).text).find(Boolean)
      seen.push({
        url: req.url ?? '',
        model: (req.url ?? '').split('/models/')[1]?.split(':')[0] ?? '',
        mimeType: inline?.mimeType ?? '',
        audioBytes: inline?.data ? Buffer.from(inline.data, 'base64').byteLength : 0,
        promptText: promptPart ?? ''
      })

      if (status !== 200) {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'no' } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: reply }] } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  base = `http://127.0.0.1:${port}`

  // The key reaches the driver through the environment, which is the same
  // path a machine without an encrypted store would use.
  h = await launch({ env: { GEMINI_API_KEY: 'spec64-key' } })
  await invoke(h.page, 'settings:patch', {
    transcription: {
      mode: 'cloud',
      cloudProvider: 'gemini',
      language: 'en',
      // The fixture below is the only audio this test may hear.
      microphoneId: 'no-such-microphone'
    },
    ai: { providers: { gemini: { baseUrl: base } } }
  })
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await h?.close()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
})

/**
 * Feeds something shaped like speech, as a microphone would.
 *
 * Syllables rather than a tone: the driver decides whether a window is worth
 * sending by its dynamic range, and a continuous tone is — correctly — not
 * speech. A tone here would test the gate rather than the provider.
 */
async function pushAudio(page: Page, seconds: number): Promise<void> {
  await page.evaluate(async (total) => {
    const rate = 16_000
    const step = 0.25
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    for (let elapsed = 0; elapsed < total; elapsed += step) {
      const count = Math.round(rate * step)
      const pcm = new Int16Array(count)
      for (let i = 0; i < count; i += 1) {
        const t = (elapsed * rate + i) / rate
        // Roughly four syllables a second, with real gaps between them.
        const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.6 * t)) ** 2
        const f0 = 130 + 30 * Math.sin(2 * Math.PI * 1.7 * t)
        let v = 0
        for (let h = 1; h <= 12; h += 1) v += Math.sin(2 * Math.PI * f0 * h * t) / h
        pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 0.25 * syllable * 12_000)))
      }
      await api['transcribe:pushAudio'](pcm.buffer, false)
    }
  }, seconds)
}

const lines = (): Promise<TranscriptLine[]> => storeState<TranscriptLine[]>(h.page, 'transcript')

const freshSession = async (): Promise<void> => {
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
    }).__STORE__
    await store.getState().newTranscriptSession()
  })
  seen.length = 0
  await invoke(h.page, 'transcribe:start', 'cloud')
}

test('Gemini is offered as a cloud provider and starts without complaint', async () => {
  await freshSession()
  const status = await storeState<{ state: string; message?: string }>(h.page, 'transcription')
  expect(status.state, `Gemini did not start: ${status.message ?? ''}`).not.toBe('error')
})

test('a window of audio is posted as an inline part, and the words come back', async () => {
  reply = 'and the word was made flesh'
  await pushAudio(h.page, 10)
  await expect.poll(() => seen.length, { timeout: 20_000 }).toBeGreaterThan(0)

  const request = seen[0]
  expect(request.url, 'the key must travel in the query string, as Gemini expects').toContain(
    'key=spec64-key'
  )
  expect(request.url).toContain(':generateContent')
  expect(request.model, 'a model that accepts audio must be named').toContain('gemini')
  expect(request.mimeType, 'the audio has to be declared as WAV').toBe('audio/wav')
  expect(request.audioBytes, 'no audio was actually sent').toBeGreaterThan(16_000)
  expect(request.promptText.toLowerCase(), 'the model has to be told to transcribe, not describe').toContain(
    'transcribe'
  )

  await expect
    .poll(async () => (await lines()).map((l) => l.text).join(' '), { timeout: 20_000 })
    .toContain('and the word was made flesh')
})

test('an answer about the audio is not mistaken for the audio', async () => {
  await freshSession()
  reply = 'There is no speech in this audio recording.'
  await pushAudio(h.page, 10)
  await expect.poll(() => seen.length, { timeout: 20_000 }).toBeGreaterThan(0)
  await h.page.waitForTimeout(1500)

  const text = (await lines()).map((l) => l.text).join(' ')
  expect(text, 'the model commenting on the recording must not become transcript').toBe('')
})

test('a transcript the model wrapped in quotes is unwrapped', async () => {
  await freshSession()
  reply = '"the Lord is my shepherd"'
  await pushAudio(h.page, 10)
  await expect
    .poll(async () => (await lines()).map((l) => l.text).join(' '), { timeout: 20_000 })
    .toContain('the Lord is my shepherd')
  // The quotes the model put round it are not part of what was said.
  expect((await lines()).map((l) => l.text).join(' ')).not.toContain('"')
})

test('a provider failure is reported without ending the service', async () => {
  await freshSession()
  status = 500
  try {
    await pushAudio(h.page, 10)
    await expect.poll(() => seen.length, { timeout: 20_000 }).toBeGreaterThan(0)
    await h.page.waitForTimeout(1000)
    const state = await storeState<{ state: string }>(h.page, 'transcription')
    expect(state.state, 'one failed window must not stop the session').toBe('listening')
  } finally {
    status = 200
  }

  // And it recovers on the next window rather than staying broken.
  reply = 'he restoreth my soul'
  await pushAudio(h.page, 10)
  await expect
    .poll(async () => (await lines()).map((l) => l.text).join(' '), { timeout: 20_000 })
    .toContain('he restoreth my soul')
})

test('silence is never billed to the provider', async () => {
  await freshSession()
  await h.page.evaluate(async () => {
    const rate = 16_000
    const api = (window as unknown as {
      autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
    }).autosermon
    for (let i = 0; i < 40; i += 1) {
      await api['transcribe:pushAudio'](new Int16Array(rate / 4).buffer, false)
    }
  })
  await h.page.waitForTimeout(2500)
  expect(seen.length, 'an empty room must not be sent to a paid provider').toBe(0)
})
