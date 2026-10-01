/**
 * Transcription, from the socket to the ledger.
 *
 * The existing pipeline specs push text straight into the service with
 * `transcribe:pushText`, which skips every driver: the words never cross a
 * socket, never come back as a provider frame, and never cost a minute. That
 * leaves the parts a church actually depends on untested —
 *
 *   - the remote driver reading real frames off a real WebSocket,
 *   - the cloud driver turning captured PCM into a 16 kHz WAV request and
 *     turning the answer back into a line,
 *   - the fallback ladder, which decides which engine is running (and so what
 *     leaves the building) when the chosen one cannot start,
 *   - paragraph bookkeeping, which is what the operator reads,
 *   - the export files, whose *contents* nothing has ever looked at,
 *   - and cloud minutes, which are money.
 *
 * So these drive the real drivers: `startFakeAsr()` for remote, and a local
 * HTTP server standing in for a Whisper-compatible provider and for the
 * AutoSermon gateway. Nothing here asserts that a call returned — it asserts
 * what the app sent, what state changed, and what it refused to do.
 */
import { _electron as electron, expect, test, type Page } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { AccountState } from '../../src/shared/entitlements'
import { CLOUD_TRANSCRIPTION_LIVE } from '../../src/shared/cloud'
import type {
  Detection,
  ProgramState,
  ServiceItem,
  TranscriptLine,
  TranscriptSession,
  TranscriptionStatus
} from '../../src/shared/types'

let h: Harness
let asr: FakeAsr
let cloud: FakeCloud

/* -------------------------------------------------------- fake provider */

interface CloudRequest {
  path: string
  auth: string
  body: Buffer
}

interface FakeCloud {
  /** Base URL; `/v1/...` serves a Whisper provider, `/api/v1/...` the gateway. */
  url: string
  requests: CloudRequest[]
  /** Only the transcription requests, in order. */
  audio: () => CloudRequest[]
  /** Bodies of every `/api/v1/me` sync, so metering can be seen arriving. */
  reported: () => Array<Record<string, number>>
  /** What the next transcription request answers with. */
  reply: (text: string) => void
  /** Force a provider failure. */
  failWith: (status: number) => void
  /** The entitlement snapshot the gateway hands back. */
  snapshot: {
    email: string
    plan: string
    active: boolean
    usage: { credits: number; minutes: number; since: string; devices: number }
  }
  close: () => Promise<void>
}

/** The bearer the fake gateway issues; the cloud driver must present it. */
const ACCESS_TOKEN = 'spec37-access-token'

/**
 * One server for both outward-facing things the cloud path talks to: a
 * Whisper-compatible provider and the AutoSermon gateway. Keeping them in one
 * process means a test can assert that audio and entitlements agree — that a
 * session which posted audio is the same one that billed minutes.
 */
async function startFakeCloud(): Promise<FakeCloud> {
  const requests: CloudRequest[] = []
  const reported: Array<Record<string, number>> = []
  const state = { text: 'the provider heard this line', status: 200 }
  const snapshot = {
    email: 'spec37@example.com',
    plan: 'standard',
    active: true,
    usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
  }

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const path = (req.url ?? '').split('?')[0]
      requests.push({ path, auth: String(req.headers.authorization ?? ''), body })

      const json = (code: number, value: unknown): void => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }

      if (path.endsWith('/device/refresh')) {
        json(200, { accessToken: ACCESS_TOKEN, expiresIn: 3600 })
        return
      }
      if (path.endsWith('/api/v1/me')) {
        let parsed: Record<string, number> = {}
        try {
          parsed = JSON.parse(body.toString('utf8') || '{}') as Record<string, number>
        } catch {
          /* an unreadable body is itself worth recording as empty */
        }
        reported.push(parsed)
        // Behave like a ledger: what the app reports is added to the balance
        // it reads back, so a test can watch a minute make the round trip.
        snapshot.usage.minutes += Number(parsed.usedMinutes ?? 0)
        snapshot.usage.credits += Number(parsed.usedCredits ?? 0)
        json(200, snapshot)
        return
      }
      if (path.endsWith('/audio/transcriptions')) {
        if (state.status !== 200) {
          json(state.status, { error: 'the provider is unhappy' })
          return
        }
        json(200, { text: state.text })
        return
      }
      json(404, { error: `no route for ${path}` })
    })
  })

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    audio: () => requests.filter((r) => r.path.endsWith('/audio/transcriptions')),
    reported: () => reported,
    reply: (text) => {
      state.text = text
    },
    failWith: (status) => {
      state.status = status
    },
    snapshot,
    close: () => new Promise<void>((done) => server.close(() => done()))
  }
}

/* ------------------------------------------------------------- utilities */

const status = (page: Page): Promise<TranscriptionStatus> =>
  storeState<TranscriptionStatus>(page, 'transcription')

const lines = (page: Page): Promise<TranscriptLine[]> => storeState<TranscriptLine[]>(page, 'transcript')

const detections = (page: Page): Promise<Detection[]> => storeState<Detection[]>(page, 'detections')

/** Collects toasts, which is where the app says which engine it fell back to. */
async function watchToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __T37__?: string[]
      autosermon: { on: (fn: (e: { type: string; message?: string }) => void) => void }
    }
    if (w.__T37__) return
    w.__T37__ = []
    w.autosermon.on((e) => {
      if (e.type === 'toast' && e.message) w.__T37__!.push(e.message)
    })
  })
}

async function takeToasts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __T37__?: string[] }
    const out = w.__T37__ ?? []
    w.__T37__ = []
    return out
  })
}

/** Starts a clean session and empties the renderer's view of it. */
async function freshSession(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const store = (
      window as unknown as {
        __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } }
      }
    ).__STORE__
    await store.getState().newTranscriptSession()
  })
}

/**
 * Pushes captured audio exactly as the renderer does: 250 ms chunks of signed
 * 16-bit mono PCM at 16 kHz, built inside the page so the buffer crosses the
 * real preload bridge rather than Playwright's serialiser.
 *
 * 16 kHz because that is the contract, not the Sample rate setting. This used
 * to synthesise at 48 kHz "as the renderer does", which the renderer has never
 * done — TranscriptPanel downsamples to a hard-coded 16 kHz before every push.
 * The wrong premise hid a real defect: main resampled a second time, from the
 * capture-rate setting, so a default install decimated every sermon 3:1 before
 * the recogniser heard it. Feeding 48 kHz here made that second resample
 * produce correct audio and the suite stayed green.
 */
async function pushAudio(page: Page, seconds: number, opts: { silent?: boolean } = {}): Promise<void> {
  await page.evaluate(
    async ({ seconds, silent }) => {
      const rate = 16_000
      const chunkSeconds = 0.25
      const api = (window as unknown as {
        autosermon: Record<string, (...args: unknown[]) => Promise<unknown>>
      }).autosermon
      for (let elapsed = 0; elapsed < seconds; elapsed += chunkSeconds) {
        const count = Math.round(rate * chunkSeconds)
        const pcm = new Int16Array(count)
        if (!silent) {
          /*
           * Syllables, not a tone. The driver decides whether a window is
           * worth a paid request by its dynamic range, and a continuous tone
           * is — correctly — not speech: only windows straddling the moment
           * the tone started or stopped would have been sent, which made what
           * reached the provider depend on where the cut happened to fall.
           */
          for (let i = 0; i < count; i++) {
            const t = elapsed + i / rate
            const syllable = Math.max(0, Math.sin(2 * Math.PI * 3.6 * t)) ** 2
            const f0 = 130 + 30 * Math.sin(2 * Math.PI * 1.7 * t)
            let v = 0
            for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h
            /*
             * Over a room floor, not over digital silence. A real microphone
             * never returns nothing between syllables, and the driver cuts its
             * windows at the quietest moment it can find — given true silence
             * it keeps waiting for a better one and the window never closes.
             */
            const room = (Math.random() * 2 - 1) * 1200
            pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 0.25 * syllable * 12000 + room)))
          }
        }
        await api['transcribe:pushAudio'](pcm.buffer, false)
      }
    },
    { seconds, silent: opts.silent === true }
  )
}

/** Reads the fmt chunk of a WAV so a request can be checked, not just counted. */
function wavFormat(body: Buffer): { rate: number; channels: number; bits: number } | null {
  const riff = body.indexOf('RIFF')
  if (riff < 0 || body.length < riff + 44) return null
  return {
    channels: body.readUInt16LE(riff + 22),
    rate: body.readUInt32LE(riff + 24),
    bits: body.readUInt16LE(riff + 34)
  }
}

test.beforeAll(async () => {
  cloud = await startFakeCloud()
  asr = await startFakeAsr()
  h = await launch()
  await watchToasts(h.page)
  await invoke(h.page, 'settings:patch', {
    transcription: {
      mode: 'remote',
      remoteUrl: asr.url,
      keepHistory: true,
      silenceTimeout: 30,
      /*
       * The audio these tests push is the only audio they may hear.
       *
       * Starting transcription opens the operator's real microphone, and the
       * room reaches the same driver — so a suite asserting that an empty room
       * is never billed to the provider was measuring this machine's fan.
       */
      microphoneId: 'no-such-microphone'
    },
    // Detection must stay on the offline tier: an online paraphrase pass would
    // measure a model provider, not this app.
    bible: { paraphrase: { mode: 'offline' } }
  })
})

test.afterAll(async () => {
  await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await cloud?.close()
  await h?.close()
})

/* ===================================================== remote, real socket */

test.describe('remote mode over a real socket', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
  })

  test('the app connects, and words sent by the server become transcript lines', async () => {
    await freshSession(h.page)
    // Not "a line appeared": this exact sentence, sent over the socket by the
    // server, is what the operator must be able to read back.
    asr.say('and the word became flesh and dwelt among us')

    await expect
      .poll(async () => (await lines(h.page)).map((l) => l.text).join(' | '), { timeout: 8000 })
      .toContain('word became flesh')

    const st = await status(h.page)
    expect(st.state, 'a connected remote driver is listening').toBe('listening')
    expect(st.mode, 'the status must name the engine actually running').toBe('remote')
  })

  test('an interim result is replaced in place, not appended', async () => {
    await freshSession(h.page)
    asr.say('the lord is my', false)
    await expect.poll(async () => (await lines(h.page)).length, { timeout: 5000 }).toBe(1)
    const [interim] = await lines(h.page)

    asr.say('the lord is my shepherd', false)
    asr.say('the lord is my shepherd i shall not want', true)

    await expect
      .poll(async () => (await lines(h.page))[0]?.text ?? '', { timeout: 5000 })
      .toContain('i shall not want')

    const after = await lines(h.page)
    // Three frames, one paragraph: an ASR that revises itself must not leave
    // the operator reading the same sentence three times.
    expect(after.length, 'interim frames must not each add a line').toBe(1)
    expect(after[0].id, 'the line id is what makes the renderer replace').toBe(interim.id)
    expect(after[0].final).toBe(true)
  })

  test('the level meter reports activity for a driver that carries no audio', async () => {
    // Remote sends text, never PCM, so the meter has nothing to measure. It
    // falls back to "words are arriving" — and must fall to zero when they
    // stop, or the operator cannot tell a dead feed from a quiet room.
    await expect.poll(async () => (await status(h.page)).level, { timeout: 6000 }).toBe(0)
    asr.say('a word to wake the meter')
    await expect.poll(async () => (await status(h.page)).level, { timeout: 4000 }).toBeGreaterThan(0)
  })

  test('a remote that speaks plain text or the event envelope is still understood', async () => {
    // A server that is not AutoSermon, named by a URL with its own path: the
    // path is used as typed, and a bare string or a {line} envelope is read.
    const raw = await startRawAsr()
    try {
      await invoke(h.page, 'transcribe:stop')
      await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: raw.url } })
      await invoke(h.page, 'transcribe:start', 'remote')
      await raw.connected()
      await freshSession(h.page)

      raw.send('a bare string from a simple server')
      await expect
        .poll(async () => (await lines(h.page)).map((l) => l.text).join(' '), { timeout: 6000 })
        .toContain('bare string')

      raw.send(JSON.stringify({ type: 'transcription:line', line: { text: 'sent inside an envelope', final: true } }))
      await expect
        .poll(async () => (await lines(h.page)).map((l) => l.text).join(' '), { timeout: 6000 })
        .toContain('inside an envelope')
    } finally {
      await invoke(h.page, 'transcribe:stop')
      await raw.close()
      await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
    }
  })

  test('a dropped connection reconnects instead of ending the service', async () => {
    // Church wifi drops. The session must survive it: say so once, keep the
    // transcript, come back on its own, and go on hearing words.
    const raw = await startRawAsr()
    try {
      await invoke(h.page, 'transcribe:stop')
      await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: raw.url } })
      await invoke(h.page, 'transcribe:start', 'remote')
      await raw.connected()
      await freshSession(h.page)
      raw.send(JSON.stringify({ text: 'said before the wifi went', final: true }))
      await expect.poll(async () => (await lines(h.page)).length, { timeout: 6000 }).toBe(1)

      await takeToasts(h.page)
      const reconnected = raw.nextConnection()
      raw.drop()

      const said: string[] = []
      await expect
        .poll(
          async () => {
            said.push(...(await takeToasts(h.page)))
            return said.join(' | ')
          },
          { timeout: 8000 }
        )
        .toMatch(/dropped/i)

      await reconnected
      raw.send(JSON.stringify({ text: 'and heard again afterwards', final: true }))
      await expect
        .poll(async () => (await lines(h.page)).map((l) => l.text).join(' '), { timeout: 8000 })
        .toContain('heard again afterwards')

      const st = await status(h.page)
      expect(st.state, 'a reconnect is not an error state').toBe('listening')
      expect(
        (await lines(h.page)).map((l) => l.text).join(' '),
        'what was already said must survive the drop'
      ).toContain('before the wifi went')
    } finally {
      await invoke(h.page, 'transcribe:stop')
      await raw.close()
      await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
    }
  })

  test('Test in Settings connects the way Remote mode does', async () => {
    /*
     * The address is typed the way Settings → Network shows it on the other
     * computer, host and port, and Test answers for the socket Remote mode
     * opens. It used to fetch the typed text from the page, which another
     * AutoSermon refuses (no CORS), so every real one tested Unreachable.
     */
    expect(asr.url, 'the stand-in is addressed as an operator types it').toMatch(/^127\.0\.0\.1:\d+$/)
    const good = await invoke<{ ok: boolean; ms?: number }>(h.page, 'transcribe:testRemote', asr.url)
    expect(good.ok, 'the stand-in AutoSermon answered').toBe(true)

    // Nothing listens on port 1: the answer says what to turn on, in one sentence.
    const bad = await invoke<{ ok: boolean; error?: string }>(h.page, 'transcribe:testRemote', '127.0.0.1:1')
    expect(bad.ok).toBe(false)
    expect(bad.error).toMatch(/^No AutoSermon answered at 127\.0\.0\.1:1; turn on its server in Settings → Network\.$/)

    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
      ).__STORE__
      store.getState().setSettingsPage('transcription')
    })
    const field = h.page.getByPlaceholder('192.168.1.20:9876')
    await expect(field, 'the example is an address Remote mode can use').toHaveValue(asr.url)
    await h.page.getByRole('button', { name: 'Test', exact: true }).click()
    await expect(h.page.getByText('Reachable', { exact: true })).toBeVisible({ timeout: 8000 })
    await expect(h.page.getByText(/^Responded in \d+ ms$/)).toBeVisible()
  })
})

/* ================================================== paragraph bookkeeping */

test.describe('paragraphs', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
  })

  test('finals inside the silence window join one paragraph', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { silenceTimeout: 30 } })
    await freshSession(h.page)

    asr.say('the apostle paul writes from a prison cell')
    await expect.poll(async () => (await lines(h.page)).length, { timeout: 5000 }).toBe(1)
    asr.say('and he says he has learned to be content')

    await expect
      .poll(async () => (await lines(h.page))[0]?.text ?? '', { timeout: 5000 })
      .toContain('learned to be content')

    const after = await lines(h.page)
    expect(after.length, 'continuous speech is one paragraph').toBe(1)
    expect(after[0].text, 'the earlier sentence must still be there').toContain('prison cell')
  })

  test('a gap longer than the silence timeout starts a new paragraph', async () => {
    await invoke(h.page, 'settings:patch', { transcription: { silenceTimeout: 1 } })
    await freshSession(h.page)

    asr.say('let us pray together')
    await expect.poll(async () => (await lines(h.page)).length, { timeout: 5000 }).toBe(1)
    // Longer than the timeout the setting just asked for.
    await h.page.waitForTimeout(1600)
    asr.say('now turn with me in your bibles')

    await expect.poll(async () => (await lines(h.page)).length, { timeout: 5000 }).toBe(2)
    const after = await lines(h.page)
    expect(after[0].text).toContain('pray together')
    expect(after[1].text).toContain('turn with me')
    expect(after[1].t, 'the second paragraph starts later in the session').toBeGreaterThan(after[0].t)
    await invoke(h.page, 'settings:patch', { transcription: { silenceTimeout: 30 } })
  })

  test('text pushed while nothing is listening is dropped, not queued', async () => {
    await invoke(h.page, 'transcribe:stop')
    await freshSession(h.page)
    await invoke(h.page, 'transcribe:pushText', 'a line from a renderer that is ahead of us', true)
    await h.page.waitForTimeout(500)
    expect(await lines(h.page), 'no driver, no line').toEqual([])
    await invoke(h.page, 'transcribe:start', 'remote')
  })
})

/* ======================================================== detection tiers */

test.describe('detection from live speech', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 30 }
    })
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
  })

  test('a reference spoken in words, not digits, is detected', async () => {
    await freshSession(h.page)
    // Nobody preaching says "John three colon sixteen". The spoken-number
    // normaliser is the whole reason tier 1 works on real speech.
    asr.say('turn with me now to john chapter three verse sixteen')

    await expect.poll(async () => (await detections(h.page)).length, { timeout: 8000 }).toBeGreaterThan(0)
    const [found] = await detections(h.page)
    expect(found.ref).toBe('John 3:16')
    expect(found.kind).toBe('direct')
    expect(found.verses[0]?.text ?? '', 'a detection carries the text, not just a label').toContain(
      'God so loved the world'
    )
  })

  test('the same reference spoken twice raises one detection', async () => {
    await freshSession(h.page)
    const romans = async (): Promise<number> =>
      (await detections(h.page)).filter((d) => d.ref === 'Romans 8:28').length

    asr.say('as it says in romans chapter eight verse twenty eight')
    await expect.poll(romans, { timeout: 8000 }).toBe(1)

    asr.say('again romans chapter eight verse twenty eight')
    await h.page.waitForTimeout(1500)
    // A preacher returns to their text constantly; the panel must not fill up
    // with the same verse over and over.
    expect(await romans(), 'a repeat must be deduplicated').toBe(1)
  })

  /*
   * Since 7b3e97b a called verse does not wait for the words to settle: the
   * verse budget is under a second, and settling costs more than that. What a
   * half-heard line still may not do is put up a bare chapter — that is what
   * the middle of an utterance looks like, and the verse is a word away.
   */
  test('an interim line raises a verse it names, and nothing for a bare chapter', async () => {
    await freshSession(h.page)
    const before = (await detections(h.page)).length

    asr.say('open your bibles to psalm one hundred and nineteen', false)
    await h.page.waitForTimeout(900)
    expect(
      (await detections(h.page)).length,
      'a half-heard chapter must not push its first verse at the operator'
    ).toBe(before)

    asr.say('open your bibles to psalm one hundred and nineteen verse eleven', false)
    await expect
      .poll(async () => (await detections(h.page)).map((d) => d.ref), { timeout: 8000 })
      .toContain('Psalms 119:11')
  })

  test('a citation does not also raise a paraphrase match on its own numbers', async () => {
    /*
     * The strict paraphrase guard exists so a chunk "must genuinely share
     * wording with the verse". The number words of a spoken citation are not
     * wording — but they are content tokens, so "chapter eight verse twenty
     * eight" overlaps a genealogy that counts to the same numbers, and the
     * operator gets Ezra beside Romans while the preacher is still talking.
     */
    // The shipped defaults for the paraphrase tier, so this is about the
    // strict guard rather than about how the spec happens to be configured.
    await invoke(h.page, 'settings:patch', {
      bible: { paraphrase: { enabled: true, strict: true, threshold: 60 } }
    })
    await freshSession(h.page)

    asr.say('as it says in romans chapter eight verse twenty eight')
    await expect
      .poll(async () => (await detections(h.page)).map((d) => d.ref), { timeout: 8000 })
      .toContain('Romans 8:28')
    // Tier 2 runs off the hot path, so give it time to land before judging.
    await h.page.waitForTimeout(1500)

    const found = await detections(h.page)
    expect(
      found.map((d) => `${d.ref} (${d.kind} ${d.confidence})`),
      'the citation itself must not mint verses the preacher never named'
    ).toEqual(['Romans 8:28 (direct 100)'])
  })

  test('the socket-to-detection path stays inside a usable budget', async () => {
    await freshSession(h.page)
    // The whole chain a spoken verse travels: server frame -> WebSocket ->
    // driver -> session -> tier 1 -> renderer. Each reference is different,
    // because a repeat would measure the dedupe path instead.
    const refs = [
      'as it says in genesis chapter one verse one',
      'look at matthew chapter five verse nine',
      'consider proverbs chapter three verse five',
      'see isaiah chapter forty verse thirty one',
      'read hebrews chapter eleven verse one',
      'in ephesians chapter two verse eight',
      'james chapter one verse five tells us'
    ]
    const runs: number[] = []
    for (const ref of refs) {
      const before = (await detections(h.page)).length
      const t0 = Date.now()
      asr.say(ref)
      await expect
        .poll(async () => (await detections(h.page)).length, {
          timeout: 8000,
          intervals: [5, 5, 10, 10, 20]
        })
        .toBeGreaterThan(before)
      runs.push(Date.now() - t0)
    }
    const median = runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)]
    console.log(`[latency] remote frame -> detection visible: ${median}ms median`)
    // Includes a loopback socket, the renderer round trip and poll
    // granularity. A model call in this path would blow straight past it.
    expect(median, `remote frame to detection took ${median}ms`).toBeLessThan(600)
  })
})

/* ========================================================= voice commands */

test.describe('voice commands', () => {
  let songId = ''

  test.beforeAll(async () => {
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 30 },
      songs: { hotkeysEnabled: true }
    })
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()
    const snap = await invoke<{ items: ServiceItem[] }>(h.page, 'library:snapshot')
    songId = snap.items.find((i) => i.slides.length > 1)?.id ?? ''
    expect(songId, 'the seeded library must have a multi-slide item to drive').toBeTruthy()
  })

  const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

  /** Puts a chapter's verse on the program the way the operator would. */
  async function showVerse(book: string, chapter: number, verse: number): Promise<void> {
    const all = await invoke<Array<{ verse: number }>>(h.page, 'bible:chapter', 'KJV', book, chapter)
    const wanted = all.filter((v) => v.verse === verse)
    await invoke(h.page, 'program:show', {
      type: 'scripture',
      verses: wanted,
      ref: `${book} ${chapter}:${verse}`,
      translation: 'KJV'
    })
  }

  test('scripture navigation obeys slide control, and moves the view when it is on', async () => {
    const ref = async (): Promise<string> => ((await program()).content as { ref?: string } | null)?.ref ?? ''
    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: false } } })
    await showVerse('John', 3, 16)
    await h.page.waitForTimeout(200)

    // "Next verse" changes the live output, the same call every other path
    // uses, so with the switch off speech must not drive the screens.
    asr.say('next verse')
    await h.page.waitForTimeout(900)
    expect(await ref(), 'slide control is off; the verse must stay').toBe('John 3:16')

    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: true } } })
    await h.page.waitForTimeout(250)
    asr.say('next verse')
    // It must actually move, not merely be accepted.
    await expect.poll(ref, { timeout: 6000 }).toBe('John 3:17')

    asr.say('previous verse')
    await expect
      .poll(async () => ((await program()).content as { ref?: string } | null)?.ref ?? '', { timeout: 6000 })
      .toBe('John 3:16')
  })

  test('a command buried mid-sentence does not fire; a trailing clause does', async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: true } } })
    const snap = await invoke<{ items: ServiceItem[] }>(h.page, 'library:snapshot')
    const item = snap.items.find((i) => i.id === songId)!
    await invoke(h.page, 'program:show', {
      type: 'slide',
      itemId: item.id,
      slideIndex: 0,
      slide: item.slides[0]
    })
    await h.page.waitForTimeout(200)

    const slideIndex = async (): Promise<number> =>
      ((await program()).content as { slideIndex?: number } | null)?.slideIndex ?? -1
    expect(await slideIndex()).toBe(0)

    // Ordinary preaching, containing the words of a command.
    asr.say('we should move on to the next slide in a moment but first let us pray')
    await h.page.waitForTimeout(900)
    expect(await slideIndex(), 'preaching about a slide must not advance the output').toBe(0)

    // The same words as the whole trailing clause do fire.
    asr.say('alright church, next slide')
    await expect.poll(slideIndex, { timeout: 6000 }).toBe(1)
  })

  test('slide control off leaves the audience output alone', async () => {
    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: false } } })
    await h.page.waitForTimeout(250)
    const slideIndex = async (): Promise<number> =>
      ((await program()).content as { slideIndex?: number } | null)?.slideIndex ?? -1
    const before = await slideIndex()

    asr.say('next slide')
    await h.page.waitForTimeout(900)
    expect(await slideIndex(), 'the switch is off; speech must not drive the screen').toBe(before)
  })

  test('a spoken command is consumed rather than passed on as content', async () => {
    // "go to verse 16" moves the view; it must not also be handed to the
    // detector, or every navigation command would mint a detection.
    await invoke(h.page, 'settings:patch', { hotkeys: { voiceSlideControl: { key: '', enabled: true } } })
    await showVerse('Romans', 8, 1)
    await freshSession(h.page)
    await h.page.waitForTimeout(200)

    asr.say('go to verse 28')
    await expect
      .poll(async () => ((await program()).content as { ref?: string } | null)?.ref ?? '', { timeout: 6000 })
      .toBe('Romans 8:28')
    expect(await detections(h.page), 'a command line is not sermon content').toEqual([])
  })
})

/* ======================================================== mode fallback */

test.describe('mode fallback', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'transcribe:stop')
    // A usable cloud engine that is not AutoSermon Cloud: the operator's own
    // Whisper key, pointed at the local stand-in for the provider.
    await invoke(h.page, 'settings:setSecret', 'openai', 'spec37-openai-key')
    await invoke(h.page, 'settings:patch', {
      transcription: { cloudProvider: 'openai' },
      ai: { providers: { openai: { baseUrl: `${cloud.url}/v1` } } }
    })
  })

  test('local with nothing to run it degrades to cloud, and says which engine is running', async () => {
    await takeToasts(h.page)
    await invoke(h.page, 'transcribe:start', 'local')

    const st = await status(h.page)
    expect(st.state, 'the fallback must leave a running session').toBe('listening')
    expect(st.mode, 'the status must name the engine that actually started').toBe('cloud')

    const said = await takeToasts(h.page)
    expect(said.join(' | '), 'an operator must never wonder which engine is running').toMatch(
      /Using cloud transcription instead/i
    )
    /*
     * AutoSermon downloads the speech models but ships no engine to read
     * them, so the engine is what is missing on a fresh install — and the
     * message has to name the control that can fix it, which the old
     * "install it from Settings" did not.
     */
    expect(said.join(' | '), 'and must be told why it changed').toMatch(/whisper\.cpp|not installed/i)
    expect(said.join(' | '), 'and pointed at something they can actually do').toMatch(
      /Locate engine|Settings/i
    )
  })

  test('the fallback engine is the one that actually receives the audio', async () => {
    // Naming cloud in the status is not enough: the capture path has to be
    // rewired, or the session is silently deaf.
    const before = cloud.audio().length
    cloud.reply('the fallback engine heard this')
    await freshSession(h.page)
    await pushAudio(h.page, 5)

    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)
    await expect
      .poll(async () => (await lines(h.page)).map((l) => l.text).join(' '), { timeout: 10_000 })
      .toContain('fallback engine heard this')
    await invoke(h.page, 'transcribe:stop')
  })

  test('remote never degrades to another engine behind the operator', async () => {
    // Remote names a machine the operator chose. Quietly using something else
    // would be a lie about where the audio is going.
    const before = cloud.audio().length
    await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: '' } })

    let message = ''
    await invoke(h.page, 'transcribe:start', 'remote').catch((err: Error) => {
      message = err.message
    })
    expect(message, 'a remote with no address must refuse and say so').toMatch(/remote AutoSermon address/i)

    const st = await status(h.page)
    expect(st.state).toBe('error')
    expect(st.mode, 'a refused remote start must not report another mode').toBe('remote')
    expect(cloud.audio().length, 'nothing may have been sent to a cloud provider').toBe(before)
    await invoke(h.page, 'settings:patch', { transcription: { remoteUrl: asr.url } })
  })

  test('when no engine on the ladder can start, the original reason is reported', async () => {
    // Groq with no key, and nothing to run Local: both rungs fail, so the
    // operator must be told about the mode they actually chose.
    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'groq' } })
    let message = ''
    await invoke(h.page, 'transcribe:start', 'local').catch((err: Error) => {
      message = err.message
    })
    expect(message, 'the message must be about local, the mode that was asked for').toMatch(
      /speech engine|not installed/i
    )

    const st = await status(h.page)
    expect(st.state).toBe('error')
    expect(st.mode).toBe('local')
    expect(st.message, 'the status carries the reason too').toBeTruthy()
    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'openai' } })
  })
})

/* ================================================ cloud over HTTP (own key) */

test.describe('cloud mode with the church own key', () => {
  test.beforeAll(async () => {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    cloud.failWith(200)
    // The operator's own Whisper key, pointed at the local stand-in provider.
    await invoke(h.page, 'settings:setSecret', 'openai', 'spec37-openai-key')
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'cloud', cloudProvider: 'openai', sampleRate: 48_000 },
      ai: { providers: { openai: { baseUrl: `${cloud.url}/v1` } } }
    })
    await invoke(h.page, 'transcribe:start', 'cloud')
  })

  test.afterAll(async () => {
    cloud.failWith(200)
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  })

  test('captured audio reaches the provider as 16 kHz mono WAV', async () => {
    const before = cloud.audio().length
    cloud.reply('and now unto him who is able to keep you from falling')
    await freshSession(h.page)
    await pushAudio(h.page, 5)

    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)
    const sent = cloud.audio()[cloud.audio().length - 1]
    const fmt = wavFormat(sent.body)
    expect(fmt, 'the provider must receive a real WAV').not.toBeNull()
    // The renderer captures at 48 kHz; every driver is promised 16 kHz mono
    // signed-16. A regression here is silent — the provider just mishears.
    expect(fmt!.rate).toBe(16_000)
    expect(fmt!.channels).toBe(1)
    expect(fmt!.bits).toBe(16)
    expect(sent.body.toString('latin1'), 'the model must be named in the request').toContain('whisper-1')

    await expect
      .poll(async () => (await lines(h.page)).map((l) => l.text).join(' '), { timeout: 10_000 })
      .toContain('keep you from falling')
  })

  test('silence does not spend a request', async () => {
    /*
     * Flush first, then measure.
     *
     * The previous test left real speech part-way through a window. Silence
     * pushed now completes that window, and the driver posts it — correctly,
     * because it contains the speech. Taking the baseline before that flush
     * counted a legitimate request as a violation.
     *
     * Twelve seconds, because the driver decides a window is worth sending by
     * its dynamic range rather than its level: a window holding the tail of a
     * sentence and then silence has a very large range and is rightly posted,
     * where a flat level test used to drop it. The speech has to be carried
     * fully out of the buffer before the baseline means anything.
     */
    await pushAudio(h.page, 12, { silent: true })
    await h.page.waitForTimeout(4000)

    const before = cloud.audio().length
    await pushAudio(h.page, 6, { silent: true })
    // Long enough for two windows to have been cut and posted, had they been.
    await h.page.waitForTimeout(2500)
    expect(cloud.audio().length, 'an empty room must not be billed to the provider').toBe(before)
  })

  test('a provider failure is reported without ending the service', async () => {
    cloud.failWith(503)
    const before = cloud.audio().length
    await pushAudio(h.page, 5)
    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)

    await expect
      .poll(async () => (await status(h.page)).message ?? '', { timeout: 10_000 })
      .toMatch(/unavailable/)
    // The rule that outranks the others: a failure must not stop the session
    // that is running in front of a congregation.
    expect((await status(h.page)).state, 'a failed request must not end the session').toBe('listening')
    cloud.failWith(200)
  })
})

/* ============================================ the removed 'browser' mode */

test.describe('the removed browser mode cannot come back', () => {
  test('settings refuse it, however it arrives', async () => {
    const patched = await invoke<{ transcription: { mode: string } }>(h.page, 'settings:patch', {
      transcription: { mode: 'browser' }
    })
    expect(patched.transcription.mode, 'a patch must not be able to select it').not.toBe('browser')

    // The same value arriving in an imported settings file, which is the other
    // way a removed mode gets back in — a file from an older build.
    const current = await invoke<Record<string, unknown>>(h.page, 'settings:get')
    const file = join(tmpdir(), 'autosermon-e2e-out', `spec37-settings-${Date.now()}.json`)
    mkdirSync(join(tmpdir(), 'autosermon-e2e-out'), { recursive: true })
    const doctored = JSON.parse(JSON.stringify(current)) as { transcription: Record<string, unknown> }
    doctored.transcription.mode = 'browser'
    writeFileSync(file, JSON.stringify(doctored), 'utf8')

    const res = await invoke<{ ok: boolean }>(h.page, 'settings:import', file)
    expect(res.ok, 'the file itself is valid, so the import should succeed').toBe(true)
    const after = await invoke<{ transcription: { mode: string } }>(h.page, 'settings:get')
    expect(after.transcription.mode, 'an imported file must not resurrect it').not.toBe('browser')
    rmSync(file, { force: true })
  })

  test('asking the service to start it does not produce a browser driver', async () => {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    await invoke(h.page, 'settings:setSecret', 'openai', 'spec37-openai-key')
    await invoke(h.page, 'settings:patch', {
      transcription: { cloudProvider: 'openai' },
      ai: { providers: { openai: { baseUrl: `${cloud.url}/v1` } } }
    })
    // The IPC is typed, but nothing stops an old renderer or the LAN HTTP API
    // from sending the string. It has to land on an engine that exists — never
    // on a driver that accepts pushed text and pretends to be listening.
    await invoke(h.page, 'transcribe:start', 'browser').catch(() => undefined)

    const st = await status(h.page)
    expect(st.state, 'the unknown mode fell through to a real engine').toBe('listening')
    expect(st.mode, 'no driver may report itself as the mode that was removed').toBe('cloud')

    // And it listens for real: the audio goes to the cloud provider.
    const before = cloud.audio().length
    cloud.reply('the cloud engine took the unknown mode')
    await pushAudio(h.page, 5)
    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
  })

  test('the settings page offers exactly the three modes that exist', async () => {
    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
      ).__STORE__
      store.getState().setSettingsPage('transcription')
    })
    await h.page.waitForTimeout(400)

    const modeRow = h.page.locator('[role="tablist"]', { has: h.page.getByRole('tab', { name: 'Cloud' }) }).first()
    const names = await modeRow.getByRole('tab').allInnerTexts()
    expect(names.map((n) => n.trim())).toEqual(['Cloud', 'Local', 'Remote'])
  })

  test('Cloud offers only providers that work, and a key field only where a key is read', async () => {
    type Saved = { transcription: { mode: string; cloudProvider: string } }
    const before = (await invoke<Saved>(h.page, 'settings:get')).transcription
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    await invoke(h.page, 'settings:patch', { transcription: { mode: 'cloud', cloudProvider: 'autosermon' } })
    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
      ).__STORE__
      store.getState().setSettingsPage('transcription')
    })

    // Deepgram and AssemblyAI were listed as "not supported yet": no key could be saved for them.
    const picker = h.page.locator('select', { has: h.page.locator('option', { hasText: 'AutoSermon Cloud' }) }).first()
    const offered = (await picker.locator('option').allInnerTexts()).map((o) => o.trim())
    expect(offered).toEqual([CLOUD_TRANSCRIPTION_LIVE ? 'AutoSermon Cloud' : 'AutoSermon Cloud (coming soon)', 'OpenAI', 'Groq', 'Google Gemini'])
    await expect(h.page.getByText(/not supported yet/i)).toHaveCount(0)
    // AutoSermon Cloud runs on the account; the key field it showed was read by nothing.
    await expect(h.page.getByText('AutoSermon Cloud API key')).toHaveCount(0)
    // "Open AI providers" read as "OpenAI providers".
    await expect(h.page.getByRole('button', { name: 'Open AI providers' })).toHaveCount(0)
    await expect(h.page.getByText('AI providers', { exact: true }).last()).toBeVisible()

    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'groq' } })
    await expect(h.page.getByText('Groq API key')).toBeVisible()

    // A settings file from before still names a removed provider: it is taken back to one that exists.
    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'deepgram' } })
    expect((await invoke<Saved>(h.page, 'settings:get')).transcription.cloudProvider).toBe(CLOUD_TRANSCRIPTION_LIVE ? 'autosermon' : 'openai')

    await invoke(h.page, 'settings:patch', { transcription: { mode: before.mode, cloudProvider: before.cloudProvider } })
  })

  test('NVIDIA’s pair is English only: another language runs Whisper, and Settings says so', async () => {
    type Saved = { transcription: { mode: string; localModel: string; language: string } }
    const before = (await invoke<Saved>(h.page, 'settings:get')).transcription
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'local', localModel: 'nvidia-nemotron-parakeet', language: 'es' }
    })
    try {
      const models = await invoke<Array<{ id: string; active: boolean; recommended: boolean }>>(
        h.page,
        'transcribe:localModels'
      )
      const pair = models.find((m) => m.id === 'nvidia-nemotron-parakeet')!
      expect(pair.active, 'the pair is not what runs for Spanish').toBe(false)
      expect(pair.recommended, 'nor is it recommended for Spanish').toBe(false)
      expect(models.filter((m) => m.active).map((m) => m.id), 'a Whisper model runs instead').toEqual([
        expect.stringMatching(/^whisper-/)
      ])

      await h.page.evaluate(() => {
        const store = (
          window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
        ).__STORE__
        store.getState().setSettingsPage('transcription')
      })
      await expect(
        h.page.getByText(/^NVIDIA Nemotron \+ Parakeet is English only; (install (Small|Base)|(Small|Base) is used) for Spanish$/)
      ).toBeVisible({ timeout: 8000 })

      // Nothing is installed on this profile, so Local cannot start, and says why in terms of the language.
      await takeToasts(h.page)
      let refused = ''
      await invoke(h.page, 'transcribe:start', 'local').catch((err: Error) => {
        refused = err.message
      })
      const said = [refused, ...(await takeToasts(h.page))].join(' | ')
      expect(said).toMatch(/hears English only\. Install (Small|Base) in Settings → Transcription for this language/)
      expect(said, 'it never started the English model on Spanish speech').not.toMatch(/NVIDIA Nemotron \+ Parakeet is not installed/)
    } finally {
      await invoke(h.page, 'transcribe:stop').catch(() => undefined)
      await invoke(h.page, 'settings:patch', {
        transcription: { mode: before.mode, localModel: before.localModel, language: before.language }
      })
    }
  })

  test('English, regional or not, keeps NVIDIA’s pair and says nothing', async () => {
    type Saved = { transcription: { mode: string; localModel: string; language: string } }
    const before = (await invoke<Saved>(h.page, 'settings:get')).transcription
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'local', localModel: 'nvidia-nemotron-parakeet', language: 'en-GB' }
    })
    try {
      const models = await invoke<Array<{ id: string; active: boolean }>>(h.page, 'transcribe:localModels')
      expect(models.find((m) => m.active)?.id).toBe('nvidia-nemotron-parakeet')
      await h.page.evaluate(() => {
        const store = (
          window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
        ).__STORE__
        store.getState().setSettingsPage('transcription')
      })
      await h.page.waitForTimeout(600)
      await expect(h.page.getByText(/is English only/)).toHaveCount(0)
    } finally {
      await invoke(h.page, 'settings:patch', {
        transcription: { mode: before.mode, localModel: before.localModel, language: before.language }
      })
    }
  })

  test('a downloaded model can be removed, giving the disk back; Check speed can run again', async () => {
    type Saved = { transcription: { mode: string; localModel: string; language: string } }
    const before = (await invoke<Saved>(h.page, 'settings:get')).transcription
    const dir = join(h.userData, 'models')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'ggml-base.bin')
    // Base at the size it downloads at, which is what "installed" means (sparse where the disk allows).
    writeFileSync(file, '')
    truncateSync(file, 147_951_465)
    await invoke(h.page, 'settings:patch', {
      transcription: {
        mode: 'local',
        localModel: 'nvidia-nemotron-parakeet',
        language: 'en',
        // Timed once already: the button must still be there to time it again.
        modelSpeed: { 'whisper-base': { ms: 2000, seconds: 10, ratio: 5, measuredAt: Date.now() } }
      }
    })
    try {
      const listed = await invoke<Array<{ id: string; installed: boolean; removable: boolean }>>(
        h.page,
        'transcribe:localModels'
      )
      expect(listed.find((m) => m.id === 'whisper-base'), 'Base is installed and not in use').toMatchObject({
        installed: true,
        removable: true
      })
      // The model Local mode is set to is never offered for removal.
      const refused = await invoke<{ ok: boolean; error?: string }>(
        h.page,
        'transcribe:removeLocalModel',
        'nvidia-nemotron-parakeet'
      )
      expect(refused.ok).toBe(false)
      expect(refused.error).toMatch(/in use; choose another model first/)

      await h.page.evaluate(() => {
        const store = (
          window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }
        ).__STORE__
        // Opened afresh, so the page reads the model list with Base on disk.
        store.getState().setSettingsPage('account')
      })
      await h.page.waitForTimeout(300)
      await h.page.evaluate(() =>
        (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
          .getState()
          .setSettingsPage('transcription')
      )
      const baseRow = h.page.locator('[class*="listRow"]').filter({ hasText: /^Base/ }).first()
      await expect(baseRow.getByRole('button', { name: 'Check speed' })).toBeVisible({ timeout: 8000 })
      await baseRow.getByRole('button', { name: 'Remove' }).click()
      await h.page.getByRole('dialog', { name: 'Remove Base?' }).getByRole('button', { name: 'Remove' }).click()

      await expect.poll(() => existsSync(file), { timeout: 8000 }).toBe(false)
      await expect(h.page.getByText('Base removed.')).toBeVisible()
      await expect(baseRow.getByRole('button', { name: 'Install' })).toBeVisible()
    } finally {
      rmSync(file, { force: true })
      await invoke(h.page, 'settings:patch', {
        transcription: { mode: before.mode, localModel: before.localModel, language: before.language }
      })
    }
  })

  test('a mode that cannot start does not tell the operator to use one that no longer exists', async () => {
    // Both failure messages below are read mid-service. Sending an operator to
    // a mode that was removed — and that the settings page does not offer —
    // costs them the rest of the sermon looking for a control that is not there.
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    // A provider with no key saved, so Cloud cannot start either.
    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'groq' } })

    let cloudMessage = ''
    await invoke(h.page, 'transcribe:start', 'cloud').catch((err: Error) => {
      cloudMessage = err.message
    })
    let localMessage = ''
    await invoke(h.page, 'transcribe:start', 'local').catch((err: Error) => {
      localMessage = err.message
    })

    expect(
      [cloudMessage, localMessage].join(' | '),
      'a failure must not send the operator to a mode the app no longer has'
    ).not.toMatch(/browser/i)

    await invoke(h.page, 'settings:patch', { transcription: { cloudProvider: 'openai' } })
  })
})

/* ==================================================== history and export */

test.describe('session history and export', () => {
  let sessionId = ''

  test.beforeAll(async () => {
    await invoke(h.page, 'transcribe:stop').catch(() => undefined)
    await invoke(h.page, 'settings:patch', {
      transcription: { mode: 'remote', remoteUrl: asr.url, keepHistory: true, silenceTimeout: 1 },
      bible: { general: { addDetectedToHistory: true } }
    })
    const made = await invoke<TranscriptSession>(h.page, 'transcribe:newSession')
    sessionId = made.id
    await invoke(h.page, 'transcribe:start', 'remote')
    await asr.connected()

    asr.say('welcome church to our gathering this morning')
    await h.page.waitForTimeout(1400)
    asr.say('our reading today is from john chapter three verse sixteen')
    await expect.poll(async () => (await lines(h.page)).length, { timeout: 8000 }).toBeGreaterThan(1)
    await invoke(h.page, 'transcribe:stop')
  })

  test('the finished session is on disk with its lines and detections', async () => {
    const saved = await invoke<TranscriptSession | null>(h.page, 'transcribe:session', sessionId)
    expect(saved, 'the session must be readable back').toBeTruthy()
    expect(saved!.lines.length, 'both paragraphs are kept').toBeGreaterThan(1)
    expect(saved!.lines.map((l) => l.text).join(' ')).toContain('welcome church')
    expect(
      saved!.detections.map((d) => d.ref),
      'a verse detected during the service belongs in its transcript'
    ).toContain('John 3:16')
    expect(saved!.endedAt, 'a stopped session records when it ended').toBeTruthy()
    expect(saved!.title, 'sessions are named for the service that made them').toMatch(
      /^Service \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/
    )
  })

  test('starting a new session closes the old one and starts empty', async () => {
    const next = await invoke<TranscriptSession>(h.page, 'transcribe:newSession')
    expect(next.id).not.toBe(sessionId)
    expect(next.lines, 'a new service starts with a blank page').toEqual([])

    const listed = await invoke<Array<{ id: string; lines: number }>>(h.page, 'transcribe:sessions')
    const old = listed.find((s) => s.id === sessionId)
    expect(old, 'the finished session stays in history').toBeTruthy()
    expect(old!.lines).toBeGreaterThan(1)
  })

  test('the text export is readable and stamped', async () => {
    const res = await invoke<{ canceled: boolean; path: string | null }>(
      h.page,
      'transcribe:exportSession',
      sessionId,
      'txt'
    )
    expect(res.canceled).toBe(false)
    const body = readFileSync(res.path!, 'utf8')
    expect(body, 'the file must carry the words that were said').toContain('welcome church')
    // A transcript without timings is not usable for finding a moment again.
    expect(body).toMatch(/\[\d{2}:\d{2}\]\s+welcome church/i)
    expect(body.split('\n')[0], 'the export names the session').toMatch(/^Service \d{4}-\d{2}-\d{2}/)
  })

  test('the SRT export is a valid cue list', async () => {
    const res = await invoke<{ canceled: boolean; path: string | null }>(
      h.page,
      'transcribe:exportSession',
      sessionId,
      'srt'
    )
    expect(res.canceled).toBe(false)
    const body = readFileSync(res.path!, 'utf8')

    const cues = body
      .split(/\r?\n\r?\n/)
      .map((block) => block.trim())
      .filter(Boolean)
    expect(cues.length, 'every kept line becomes a cue').toBeGreaterThan(1)

    const toMs = (stamp: string): number => {
      const [hms, ms] = stamp.split(',')
      const [hh, mm, ss] = hms.split(':').map(Number)
      return ((hh * 60 + mm) * 60 + ss) * 1000 + Number(ms)
    }
    cues.forEach((cue, i) => {
      const [index, timing] = cue.split(/\r?\n/)
      expect(Number(index), 'cues are numbered from one, in order').toBe(i + 1)
      const match = /^(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})$/.exec(timing)
      expect(match, `cue ${i + 1} has a valid timing line: ${timing}`).toBeTruthy()
      // A cue that ends before it starts never paints in any player.
      expect(toMs(match![2]), `cue ${i + 1} must last a moment`).toBeGreaterThan(toMs(match![1]))
    })
    expect(body).toContain('welcome church')
  })

  test('the JSON export round-trips the session', async () => {
    const res = await invoke<{ canceled: boolean; path: string | null }>(
      h.page,
      'transcribe:exportSession',
      sessionId,
      'json'
    )
    expect(res.canceled).toBe(false)
    const parsed = JSON.parse(readFileSync(res.path!, 'utf8')) as TranscriptSession
    expect(parsed.id).toBe(sessionId)
    expect(parsed.lines.map((l) => l.text).join(' ')).toContain('welcome church')
    expect(parsed.detections.map((d) => d.ref)).toContain('John 3:16')
    expect(parsed.endedAt).toBeTruthy()
  })

  test('a past session becomes recap slides, saved as a presentation in the library', async () => {
    /*
     * From Transcript history, for a session that is over. This relies on
     * ai:recapSlides reading a stored session (it used to read only the live
     * one) and gating on the plan only where AutoSermon Cloud would pay for
     * it: this profile is signed out with no AI provider, and a recap is
     * composed from the service's own notes and verses.
     */
    const saved = await invoke<TranscriptSession>(h.page, 'transcribe:session', sessionId)
    await h.page.evaluate(() => {
      const store = (
        window as unknown as { __STORE__: { getState: () => { setOverlay: (o: Record<string, unknown>) => void } } }
      ).__STORE__
      store.getState().setOverlay({ transcriptHistoryOpen: true })
    })
    const dialog = h.page.getByRole('dialog', { name: 'Transcript history' })
    await expect(dialog).toBeVisible()

    // Sessions made in the same minute share a title, so find this one by what was said in it.
    const rows = dialog.locator('button', { hasText: saved.title })
    const count = await rows.count()
    let found = false
    for (let i = 0; i < count && !found; i++) {
      await rows.nth(i).click()
      // Read as one string: the line is split where its verse reference is marked.
      found = await expect
        .poll(async () => (await dialog.innerText()).replace(/\s+/g, ' ').toLowerCase(), { timeout: 1500 })
        .toContain('our reading today is from john chapter three verse sixteen')
        .then(
          () => true,
          () => false
        )
    }
    expect(found, 'the finished session is listed in Transcript history').toBe(true)

    await dialog.getByRole('button', { name: /^Recap slides/ }).click()
    const name = `${saved.title} recap`
    await expect(h.page.getByText(`Saved “${name}” to Presentations.`)).toBeVisible({ timeout: 15_000 })

    const items = await storeState<Array<{ name: string; kind: string; folderId: string | null; slides: Array<unknown> }>>(
      h.page,
      'items'
    )
    const folders = await storeState<Array<{ id: string; name: string }>>(h.page, 'folders')
    const recap = items.find((i) => i.name === name)
    expect(recap, 'the recap is a new item in the library').toBeTruthy()
    expect(recap!.kind).toBe('presentation')
    expect(folders.find((f) => f.id === recap!.folderId)?.name, 'filed with the other presentations').toBe(
      'Presentations'
    )
    expect(JSON.stringify(recap!.slides), 'the verse read in the service is in the recap').toContain('John 3:16')

    await h.page.keyboard.press('Escape')
  })

  test('exporting a session that is gone is refused, not written empty', async () => {
    await takeToasts(h.page)
    const res = await invoke<{ canceled: boolean; path: string | null }>(
      h.page,
      'transcribe:exportSession',
      'spec37-no-such-session',
      'txt'
    )
    expect(res.canceled).toBe(true)
    expect(res.path).toBeNull()
    expect((await takeToasts(h.page)).join(' '), 'the operator is told why nothing was written').toMatch(
      /no longer available/i
    )
  })
})

/* ============================================== entitlements and metering */

/**
 * These need an account that is actually signed in, which lives in the main
 * process and is only read at startup. The shared harness cannot be signed in
 * after the fact, so this describe launches its own instance against a
 * pre-seeded user-data directory and a gateway it controls.
 */
test.describe('cloud minutes and entitlements', () => {
  test.skip(!CLOUD_TRANSCRIPTION_LIVE, 'AutoSermon Cloud transcription is not live')
  let seeded: { page: Page; close: () => Promise<void> } | null = null

  test.beforeAll(async () => {
    cloud.snapshot.plan = 'standard'
    cloud.snapshot.active = true
    cloud.snapshot.usage.minutes = 0

    const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-37-'))
    writeFileSync(
      join(userData, 'account.json'),
      JSON.stringify({
        version: 1,
        account: {
          signedIn: true,
          email: 'spec37@example.com',
          plan: 'standard',
          active: true,
          usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
        },
        unreported: { credits: 0, minutes: 0 }
      }),
      'utf8'
    )
    // The token file accepts a plaintext form for machines with no keyring.
    writeFileSync(join(userData, 'account.token'), JSON.stringify({ enc: false, v: 'spec37-refresh' }), 'utf8')

    seeded = await launchSeeded(userData, { AUTOSERMON_GATEWAY: cloud.url })
    await expect
      .poll(async () => (await invoke<AccountState>(seeded!.page, 'account:state')).signedIn, { timeout: 20_000 })
      .toBe(true)
    await invoke(seeded!.page, 'settings:patch', {
      transcription: { mode: 'cloud', cloudProvider: 'autosermon', sampleRate: 48_000, keepHistory: false }
    })
  })

  test.afterAll(async () => {
    await seeded?.close()
  })

  const account = (): Promise<AccountState> => invoke<AccountState>(seeded!.page, 'account:state')

  test('AutoSermon Cloud authenticates with the account, not a pasted key', async () => {
    const before = cloud.audio().length
    cloud.reply('the gateway heard this line')
    await invoke(seeded!.page, 'transcribe:start', 'cloud')
    expect((await status(seeded!.page)).mode).toBe('cloud')

    await pushAudio(seeded!.page, 5)
    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)

    const sent = cloud.audio()[cloud.audio().length - 1]
    expect(sent.path, 'our own ASR is behind the gateway, not a provider host').toBe(
      '/api/v1/audio/transcriptions'
    )
    expect(sent.auth, 'the subscription is the authorisation').toBe(`Bearer ${ACCESS_TOKEN}`)
    await expect
      .poll(async () => (await lines(seeded!.page)).map((l) => l.text).join(' '), { timeout: 10_000 })
      .toContain('gateway heard this line')
  })

  test('minutes are metered while listening and reported to the gateway', async () => {
    const before = (await account()).usage.minutes
    // The session above is still running; let it run a measurable while.
    await seeded!.page.waitForTimeout(3000)
    await invoke(seeded!.page, 'transcribe:stop')

    const after = (await account()).usage.minutes
    expect(after, 'a cloud session draws on the subscription').toBeGreaterThan(before)
    // Whole hours would mean the clock is wrong, not that a service was long.
    expect(after - before, `metered ${(after - before).toFixed(3)} minutes`).toBeLessThan(1)

    await invoke(seeded!.page, 'account:refresh')
    const reports = cloud.reported().filter((r) => Number(r.usedMinutes ?? 0) > 0)
    expect(reports.length, 'the ledger has to see the minutes, or nobody is charged').toBeGreaterThan(0)
  })

  test('a church using its own key spends no cloud minutes', async () => {
    await invoke(seeded!.page, 'settings:setSecret', 'openai', 'spec37-own-key')
    await invoke(seeded!.page, 'settings:patch', {
      transcription: { cloudProvider: 'openai' },
      ai: { providers: { openai: { baseUrl: `${cloud.url}/v1` } } }
    })
    const before = (await account()).usage.minutes

    await invoke(seeded!.page, 'transcribe:start', 'cloud')
    await pushAudio(seeded!.page, 5)
    await seeded!.page.waitForTimeout(3000)
    await invoke(seeded!.page, 'transcribe:stop')

    // Their Whisper key, their bill. Metering it would charge twice.
    expect((await account()).usage.minutes, 'only AutoSermon Cloud draws on the plan').toBe(before)
    await invoke(seeded!.page, 'settings:patch', { transcription: { cloudProvider: 'autosermon' } })
  })

  test('a spent allowance refuses to start, and meters nothing', async () => {
    // Standard is 30 hours a month; report the whole allowance as used.
    cloud.snapshot.usage.minutes = 30 * 60
    await invoke(seeded!.page, 'account:refresh')
    await expect
      .poll(async () => (await account()).usage.minutes, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(30 * 60)

    const audioBefore = cloud.audio().length
    let message = ''
    await invoke(seeded!.page, 'transcribe:start', 'cloud').catch((err: Error) => {
      message = err.message
    })
    expect(message, 'the refusal must name the allowance, not offer an upgrade').toMatch(
      /every cloud transcription minute/i
    )
    expect((await status(seeded!.page)).state).toBe('error')

    await pushAudio(seeded!.page, 5)
    await seeded!.page.waitForTimeout(1500)
    expect(cloud.audio().length, 'a refused start must not send audio anywhere').toBe(audioBefore)

    const reportedBefore = cloud.reported().length
    await invoke(seeded!.page, 'account:refresh')
    const fresh = cloud.reported().slice(reportedBefore)
    expect(fresh.every((r) => !r.usedMinutes), 'a refused start bills nothing').toBe(true)
  })

  test('running out mid-service does not cut the session off', async () => {
    // The rule that outranks every gate: a quota may refuse to start work, but
    // it must never interrupt what is already in front of a congregation.
    cloud.snapshot.usage.minutes = 0
    await invoke(seeded!.page, 'account:refresh')
    await invoke(seeded!.page, 'transcribe:start', 'cloud')
    expect((await status(seeded!.page)).state).toBe('listening')

    cloud.snapshot.usage.minutes = 30 * 60
    await invoke(seeded!.page, 'account:refresh')
    await expect
      .poll(async () => (await account()).usage.minutes, { timeout: 10_000 })
      .toBeGreaterThanOrEqual(30 * 60)

    expect((await status(seeded!.page)).state, 'the sermon does not stop for a rolled-over quota').toBe(
      'listening'
    )
    cloud.reply('still listening after the quota ran out')
    const before = cloud.audio().length
    await pushAudio(seeded!.page, 5)
    await expect.poll(() => cloud.audio().length, { timeout: 15_000 }).toBeGreaterThan(before)
    await expect
      .poll(async () => (await lines(seeded!.page)).map((l) => l.text).join(' '), { timeout: 10_000 })
      .toContain('still listening')
    await invoke(seeded!.page, 'transcribe:stop')
  })
})

/* ------------------------------------------------------- extra harnesses */

/**
 * A WebSocket server that is not AutoSermon and sends whatever frame a test
 * wants: a bare string, a {line} envelope, a {text, final} frame. It sits at a
 * path of its own, which Remote uses as typed; an address with no path goes
 * to an AutoSermon's /ws hub, which `startFakeAsr()` stands in for.
 */
async function startRawAsr(): Promise<{
  url: string
  send: (raw: string) => void
  connected: () => Promise<void>
  /** Kills the open sockets but keeps listening, like a wifi drop. */
  drop: () => void
  /** Resolves on the next connection after this call. */
  nextConnection: () => Promise<void>
  close: () => Promise<void>
}> {
  const { WebSocketServer } = await import('ws')
  const { createServer: createHttp } = await import('node:http')
  const http = createHttp()
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const { port } = http.address() as { port: number }
  const wss = new WebSocketServer({ server: http, path: '/transcribe' })
  const clients = new Set<import('ws').WebSocket>()
  const waiters: Array<() => void> = []
  wss.on('connection', (socket) => {
    clients.add(socket)
    socket.on('close', () => clients.delete(socket))
    while (waiters.length) waiters.pop()!()
  })
  return {
    url: `ws://127.0.0.1:${port}/transcribe`,
    send: (raw) => {
      for (const c of clients) c.send(raw)
    },
    connected: () =>
      clients.size > 0 ? Promise.resolve() : new Promise<void>((resolve) => waiters.push(resolve)),
    drop: () => {
      for (const c of clients) c.terminate()
      clients.clear()
    },
    nextConnection: () => new Promise<void>((resolve) => waiters.push(resolve)),
    async close() {
      for (const c of clients) c.terminate()
      await new Promise<void>((done) => wss.close(() => done()))
      await new Promise<void>((done) => http.close(() => done()))
    }
  }
}

/**
 * Launches the app against a directory the test has already written into.
 * The harness's `launch()` owns its user-data directory and creates it empty,
 * and account state is only read once at startup — so a signed-in instance
 * cannot be produced any other way without a real gateway and a real browser.
 */
async function launchSeeded(
  userData: string,
  env: Record<string, string>
): Promise<{ page: Page; close: () => Promise<void> }> {
  const base = { ...process.env }
  delete base.ELECTRON_RUN_AS_NODE
  delete base.ELECTRON_OVERRIDE_DIST_PATH

  const app = await electron.launch({
    args: [
      join(process.cwd(), 'out/main/index.js'),
      '--disable-gpu',
      '--no-sandbox',
      `--user-data-dir=${userData}`
    ],
    env: {
      ...base,
      NODE_ENV: 'test',
      AUTOSERMON_E2E: '1',
      AUTOSERMON_USER_DATA: userData,
      AUTOSERMON_SKIP_ONBOARDING: '1',
      ...env
    },
    timeout: 60_000
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.waitForSelector('header', { timeout: 30_000 })
  return {
    page,
    async close() {
      await app.close().catch(() => undefined)
      rmSync(userData, { recursive: true, force: true })
    }
  }
}
