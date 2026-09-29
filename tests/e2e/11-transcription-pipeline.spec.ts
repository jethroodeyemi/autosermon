/**
 * Transcription pipeline overhead.
 *
 * ASR latency belongs to whichever provider is chosen and is not something
 * this app controls. What it does control is everything after a transcript
 * line arrives:
 *
 *   pushText -> line event -> detection -> operator sees a candidate verse
 *
 * These measure that overhead in isolation, so the app's contribution to the
 * total can be reported separately from the vendor's. Browser mode is the
 * reference case: it has no network hop at all.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { Detection, TranscriptionStatus } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

test.beforeAll(async () => {
  h = await launch()
  // Remote mode against a local WebSocket ASR: a real driver, a real socket
  // and the real protocol, with the words under the test's control.
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url },
    bible: { paraphrase: { mode: 'offline' } }
  })
})

test.afterAll(async () => {
  await asr?.close()
  await h?.close()
})

/** Feeds a final transcript line exactly as a driver would. */
const speak = (text: string): Promise<void> => invoke(h.page, 'transcribe:pushText', text, true)

async function median(times: number, fn: () => Promise<number>): Promise<number> {
  const runs: number[] = []
  for (let i = 0; i < times; i++) runs.push(await fn())
  return runs.sort((a, b) => a - b)[Math.floor(runs.length / 2)]
}

test.describe('session lifecycle', () => {
  test('starting and stopping transcription reports real status', async () => {
    await invoke(h.page, 'transcribe:start', 'remote')
    await expect
      .poll(async () => (await storeState<TranscriptionStatus>(h.page, 'transcription')).state, { timeout: 8000 })
      .not.toBe('idle')

    await invoke(h.page, 'transcribe:stop')
    await expect
      .poll(async () => (await storeState<TranscriptionStatus>(h.page, 'transcription')).state, { timeout: 8000 })
      .toBe('idle')
  })

  test('a line pushed into the session reaches the renderer transcript', async () => {
    await invoke(h.page, 'transcribe:start', 'remote')
    await speak('Good morning church, let us open our Bibles together.')

    await expect
      .poll(async () => (await storeState<unknown[]>(h.page, 'transcript')).length, { timeout: 5000 })
      .toBeGreaterThan(0)

    const lines = await storeState<Array<{ text: string }>>(h.page, 'transcript')
    expect(lines.some((l) => /Good morning church/i.test(l.text))).toBe(true)
  })
})

test.describe('pipeline overhead', () => {
  test('a spoken reference becomes a detection the operator can see', async () => {
    const before = (await storeState<Detection[]>(h.page, 'detections')).length
    await speak('turn with me now to Romans chapter 8 verse 28')

    await expect
      .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).length, { timeout: 5000 })
      .toBeGreaterThan(before)

    const found = await storeState<Detection[]>(h.page, 'detections')
    expect(found[0].ref).toContain('Romans 8')
    expect(found[0].verses[0]?.text ?? '').toContain('all things work together')
  })

  test('a preacher staying on one verse gets one card, not a column of them', async () => {
    /*
     * The detector forgets a reference after ten seconds, so a preacher who
     * returns to a verse is heard again — which is right, and which produced
     * a column of identical cards for a preacher who simply stayed on one.
     * Watched on a recorded service: two Isaiah 46:1, both at 100%, the same
     * quote under each, and the operator scrolling past copies to find what
     * else had been heard.
     */
    const cards = async (): Promise<Detection[]> =>
      (await storeState<Detection[]>(h.page, 'detections')).filter((d) => d.ref.startsWith('Habakkuk 2:4'))

    await speak('let us look at Habakkuk chapter 2 verse 4')
    await expect.poll(async () => (await cards()).length, { timeout: 8000 }).toBe(1)
    const first = (await cards())[0]

    // Past the detector's own window, so it genuinely raises it a second time.
    await h.page.waitForTimeout(11_000)
    await speak('again in Habakkuk chapter 2 verse 4, the just shall live by his faith')

    // Long enough that a second card would certainly have appeared by now.
    await h.page.waitForTimeout(4_000)
    const after = await cards()
    expect(after.length, 'the same reference was added a second time').toBe(1)
    expect(after[0].id, 'the card was replaced rather than refreshed in place').toBe(first.id)
    expect(after[0].at, 'the card kept the older time').toBeGreaterThanOrEqual(first.at)
  })

  test('line to detection is the app overhead on top of ASR', async () => {
    // This is the number to add to whatever the chosen ASR provider costs.
    // Repeating one reference is deduplicated on purpose, so each run quotes a
    // different verse — otherwise this would measure the dedup path.
    const refs = [
      'as it says in John chapter 3 verse 16',
      'look at Romans chapter 5 verse 8',
      'consider Psalm 23 verse 1',
      'see Isaiah chapter 40 verse 31',
      'read Genesis chapter 1 verse 1',
      'turn to Matthew chapter 5 verse 9',
      'in Proverbs chapter 3 verse 5',
      'from Hebrews chapter 11 verse 1',
      'James chapter 1 verse 5 tells us',
      'Ephesians chapter 2 verse 8 says'
    ]
    let n = 0
    const ms = await median(10, async () => {
      const before = (await storeState<Detection[]>(h.page, 'detections')).length
      const t0 = Date.now()
      await speak(refs[n++ % refs.length])
      await expect
        .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).length, {
          timeout: 5000,
          intervals: [5, 5, 10, 10, 20]
        })
        .toBeGreaterThan(before)
      return Date.now() - t0
    })

    console.log(`[latency] transcript line -> detection visible: ${ms}ms median`)
    // Generous, because it includes a renderer round trip and polling
    // granularity. A regression into model-call territory would blow past it.
    expect(ms, `line to detection took ${ms}ms`).toBeLessThan(400)
  })

  test('a line with no reference produces no detection and costs nothing', async () => {
    /*
     * Tier 1 only. This measures the hot path — the cost of a line the
     * reference parser rejects — and tier 2 is deliberately asynchronous, so
     * its matches land later and against a rolling window of earlier lines.
     * Counting them here made the test a hostage to whichever verses a loose
     * threshold happened to like.
     */
    await invoke(h.page, 'settings:patch', { bible: { paraphrase: { enabled: false } } })
    await h.page.waitForTimeout(300)
    const before = (await storeState<Detection[]>(h.page, 'detections')).length
    const t0 = Date.now()
    await speak('and that is why the early church gathered together each week')
    const elapsed = Date.now() - t0

    await h.page.waitForTimeout(400)
    expect((await storeState<Detection[]>(h.page, 'detections')).length).toBe(before)
    expect(elapsed, `a non-matching line took ${elapsed}ms`).toBeLessThan(200)
    await invoke(h.page, 'settings:patch', { bible: { paraphrase: { enabled: true } } })
  })

  test('continuous speech does not queue up behind detection', async () => {
    // 30 lines back to back, as a speaker would produce over ~90 seconds.
    const lines = [
      'the apostle Paul writes from a prison cell',
      'turn with me to Philippians chapter 4',
      'he says he has learned to be content',
      'and we know that all things work together for good',
      'let us pray together now'
    ]
    const t0 = Date.now()
    for (let i = 0; i < 30; i++) await speak(lines[i % lines.length])
    const total = Date.now() - t0

    console.log(`[latency] 30 transcript lines processed in ${total}ms`)
    // Must stay far below the ~90s a speaker would take to say them.
    expect(total, `30 lines took ${total}ms`).toBeLessThan(6000)
  })
})

test.describe('voice commands', () => {
  test('scripture navigation waits for the Screen commands switch too', async () => {
    // "go to verse 5" changes the live output, like every voice command, so
    // it obeys the one switch on Settings › Hotkeys (voice.ts).
    await invoke(h.page, 'settings:patch', {
      hotkeys: { voiceSlideControl: { key: '', enabled: false } }
    })
    await h.page.waitForTimeout(400)
    const verses = (await invoke<Array<{ verse: number }>>(h.page, 'bible:chapter', 'KJV', 'John', 3)).filter(
      (v) => v.verse === 1
    )
    await invoke(h.page, 'program:show', { type: 'scripture', verses, ref: 'John 3:1', translation: 'KJV' })
    await speak('go to verse 5')
    await h.page.waitForTimeout(600)
    const state = await invoke<{ content: { ref?: string } | null }>(h.page, 'program:state')
    expect(state.content?.ref, 'the switch is off; the verse must stay').toBe('John 3:1')
    await invoke(h.page, 'program:clear')
  })

  test('slide control obeys its setting in both positions', async () => {
    const liveRef = async (): Promise<string | null> => {
      const state = await invoke<{ blackout: boolean }>(h.page, 'program:state')
      return String(state.blackout)
    }

    // Off: "blackout" must not reach the audience display.
    await invoke(h.page, 'settings:patch', {
      hotkeys: { voiceSlideControl: { key: '', enabled: false } }
    })
    await invoke(h.page, 'program:blackout', false)
    await h.page.waitForTimeout(300)
    await speak('blackout')
    await h.page.waitForTimeout(500)
    expect(await liveRef(), 'blackout must not fire while slide control is off').toBe('false')

    // On: the same words now take effect.
    await invoke(h.page, 'settings:patch', {
      hotkeys: { voiceSlideControl: { key: '', enabled: true } }
    })
    await h.page.waitForTimeout(300)
    await speak('blackout')
    await expect
      .poll(async () => liveRef(), { timeout: 4000 })
      .toBe('true')

    await invoke(h.page, 'program:blackout', false)
    await invoke(h.page, 'settings:patch', {
      hotkeys: { voiceSlideControl: { key: '', enabled: false } }
    })
  })
})

test.describe('session history', () => {
  test('the session is written and can be read back', async () => {
    // History is opt-in; these assertions are about that setting working.
    await invoke(h.page, 'settings:patch', { transcription: { keepHistory: true } })
    await invoke(h.page, 'transcribe:start', 'remote')
    await speak('this line should be written to the session history')
    await invoke(h.page, 'transcribe:stop')
    const sessions = await invoke<Array<{ id: string; lines: number }>>(h.page, 'transcribe:sessions')
    expect(sessions.length).toBeGreaterThan(0)
    expect(sessions[0].lines).toBeGreaterThan(0)

    const full = await invoke<{ lines: unknown[] } | null>(h.page, 'transcribe:session', sessions[0].id)
    expect(full?.lines.length ?? 0).toBeGreaterThan(0)
  })

  test('a session exports to every offered format', async () => {
    const sessions = await invoke<Array<{ id: string }>>(h.page, 'transcribe:sessions')
    for (const format of ['txt', 'srt', 'json'] as const) {
      const res = await invoke<{ canceled: boolean; path?: string | null }>(
        h.page,
        'transcribe:exportSession',
        sessions[0].id,
        format
      )
      expect(res.canceled, `${format} export should write a file under E2E`).toBe(false)
      expect(res.path, `${format} export should report a path`).toBeTruthy()
    }
  })
})
