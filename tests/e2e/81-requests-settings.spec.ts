/**
 * Every "requests from the room" setting, through the real pipeline.
 *
 * The request layer is tested rule by rule in tests/unit; what those tests
 * cannot say is whether each switch on the settings page reaches it. Here the
 * words arrive from a speech server the way a recogniser's would, and each
 * setting is changed and its effect seen on the operator's strip and the
 * screens: the mode, each kind of request, the desk's names, how often a verse
 * may be held.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { HeardRequest, ProgramState, RequestSettings, ServiceItem } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr
let deck: ServiceItem

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const liveRef = async (): Promise<string | null> => ((await program()).content as { ref?: string } | null)?.ref ?? null
const liveIndex = async (): Promise<number | undefined> =>
  ((await program()).content as { slideIndex?: number } | null)?.slideIndex
const requests = (): Promise<HeardRequest[]> => storeState<HeardRequest[]>(h.page, 'requests')

const DEFAULTS: RequestSettings = {
  mode: 'act',
  scripture: true,
  deck: true,
  translation: true,
  holdTimer: true,
  takeDown: false,
  followReader: false,
  song: 'suggest',
  deskWords: ['media', 'technical', 'graphics'],
  holdRenewals: 3
}

/** A clean session with these request settings. */
const fresh = async (over: Partial<RequestSettings> = {}): Promise<void> => {
  await invoke(h.page, 'settings:patch', { voice: { requests: { ...DEFAULTS, ...over } } })
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } } }).__STORE__
      .getState()
      .newTranscriptSession()
  )
  await invoke(h.page, 'program:clear')
  await h.page.waitForTimeout(300)
}

/** Says a line, and waits for what it does. */
const say = async (text: string): Promise<void> => {
  asr.say(text, true)
  await h.page.waitForTimeout(2500)
}
const heard = async (): Promise<HeardRequest[]> => (await requests()).filter((r) => r.rule !== 'notice')

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
  const slide = (n: number): unknown => ({
    id: `req-slide-${n}-${Date.now()}`,
    kind: 'text',
    title: `Slide ${n}`,
    background: { type: 'solid', value: '#000000' },
    layers: [],
    transition: { kind: 'none', duration: 0 }
  })
  deck = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: `requests-deck-${Date.now()}`,
    kind: 'presentation',
    name: 'Requests deck',
    color: '#8b9cf5',
    slides: [slide(1), slide(2), slide(3)],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  await goTo(h.page, 'service')
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

const ASK = 'Media, can you please give us John chapter 3 verse 16.'

test.describe('the mode', () => {
  test('off hears nothing', async () => {
    await fresh({ mode: 'off' })
    await say(ASK)
    expect(await heard()).toEqual([])
    expect(await liveRef()).toBeNull()
  })

  test('suggest offers it to the operator and leaves the screens alone', async () => {
    await fresh({ mode: 'suggest' })
    await say(ASK)
    await expect.poll(async () => (await heard())[0]?.decision, { timeout: 5000 }).toBe('offered')
    expect(await liveRef()).toBeNull()
  })

  test('act puts the passage up', async () => {
    await fresh({ mode: 'act' })
    await say(ASK)
    await expect.poll(async () => (await heard())[0]?.decision, { timeout: 5000 }).toBe('acted')
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
  })
})

test.describe('each kind of request can be switched off', () => {
  test('scripture', async () => {
    await fresh({ scripture: false })
    await say(ASK)
    expect(await heard()).toEqual([])
    expect(await liveRef()).toBeNull()
  })

  test('the deck', async () => {
    const live = async (): Promise<void> => {
      await h.page.evaluate((id) => {
        const s = (window as unknown as { __STORE__: { getState: () => { setActiveItem: (x: string) => void; goLiveSlide: (x: string, i: number) => Promise<void> } } }).__STORE__.getState()
        s.setActiveItem(id)
        void s.goLiveSlide(id, 0)
      }, deck.id)
      await expect.poll(liveIndex, { timeout: 5000 }).toBe(0)
    }
    await fresh({ deck: true })
    await live()
    await say('Next slide please.')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(1)

    await fresh({ deck: false })
    await live()
    await say('Next slide please.')
    expect(await liveIndex()).toBe(0)
  })

  test('keeping a verse up, and how often', async () => {
    await fresh({ holdTimer: true, holdRenewals: 1 })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Keep it on the screen.')
    await expect.poll(async () => (await heard()).find((r) => r.rule === 'hold')?.decision, { timeout: 5000 }).toBe('acted')
    // Asked again after a pause, in a paragraph of its own: the same words
    // inside one paragraph are one request, however often it is re-read.
    await h.page.waitForTimeout(8500)
    await say('Keep it on the screen please.')
    // One renewal allowed: the second is refused, and says why.
    await expect
      .poll(async () => (await heard()).filter((r) => r.rule === 'hold').map((r) => r.decision), { timeout: 5000 })
      .toEqual(['declined', 'acted'])

    await fresh({ holdTimer: false })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Keep it on the screen.')
    expect((await heard()).some((r) => r.rule === 'hold')).toBe(false)
  })

  test('taking the screens down is off until switched on', async () => {
    await fresh({ takeDown: false })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await h.page.waitForTimeout(6500)
    await say('Take the verse off the screen please.')
    expect(await liveRef()).toBe('John 3:16')

    await fresh({ takeDown: true })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await h.page.waitForTimeout(6500)
    await say('Take the verse off the screen please.')
    await expect.poll(liveRef, { timeout: 5000 }).toBeNull()
  })

  test('following a reader who names only the number', async () => {
    for (const followReader of [false, true]) {
      await fresh({ followReader })
      await say('Media, can you please give us John chapter 3 verse 16 to 17.')
      await expect.poll(liveRef, { timeout: 5000 }).toMatch(/^John 3:16/)
      await h.page.waitForTimeout(6500)
      await say('Verse 18.')
      await h.page.waitForTimeout(1000)
      if (followReader) expect(await liveRef()).toBe('John 3:18')
      else expect(await liveRef()).toMatch(/^John 3:16/)
    }
  })

  test('a version nobody has installed is reported, and the switch silences it', async () => {
    await fresh({ translation: true })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Can you give us that in the NLT please.')
    await expect.poll(async () => (await heard()).some((r) => r.rule === 'translation'), { timeout: 5000 }).toBe(true)

    await fresh({ translation: false })
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Can you give us that in the NLT please.')
    expect((await heard()).some((r) => r.rule === 'translation')).toBe(false)
  })

  test('a song asked of the band reaches the strip, and never the screens', async () => {
    const ASK_BAND = 'Can the choir please give us Way Maker.'
    // Even in act mode: a song is the band's to start, so it is only offered.
    await fresh({ mode: 'act', song: 'suggest' })
    await say(ASK_BAND)
    await expect
      .poll(async () => (await heard()).find((r) => r.rule === 'song')?.decision, { timeout: 5000 })
      .toBe('offered')
    expect((await heard()).find((r) => r.rule === 'song')?.target).toMatch(/way maker/i)
    expect(await liveRef(), 'nothing went to the screens').toBeNull()

    await fresh({ mode: 'act', song: 'off' })
    await say(ASK_BAND)
    expect((await heard()).some((r) => r.rule === 'song'), 'the switch is off').toBe(false)
  })

  test('a song offered on the rail opens that song, and puts nothing on the screens', async () => {
    /*
     * The line used to carry "Show", which asked for the song to be carried
     * out: it was offered a second time and the operator was told "That could
     * not be carried out now." A song is the band's to start, so the rail
     * opens it from the library instead.
     */
    const song = await invoke<ServiceItem>(h.page, 'library:saveItem', {
      id: `requests-song-${Date.now()}`,
      kind: 'song',
      name: 'Way Maker',
      color: '#8b9cf5',
      slides: [
        {
          id: `requests-song-slide-${Date.now()}`,
          kind: 'text',
          title: 'Verse 1',
          background: { type: 'solid', value: '#000000' },
          layers: [],
          transition: { kind: 'none', duration: 0 }
        }
      ],
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    await fresh({ mode: 'suggest', song: 'suggest' })
    await goTo(h.page, 'service')
    await say('Can the choir please give us Way Maker.')

    const rail = h.page.locator('[aria-label="Requests heard"]')
    await expect(rail.getByRole('button', { name: 'Show' })).toHaveCount(0)
    await rail.getByRole('button', { name: 'Open' }).first().click()

    await expect.poll(() => storeState<string | null>(h.page, 'activeItemId')).toBe(song.id)
    expect(await liveRef(), 'nothing went to the screens').toBeNull()
    expect((await heard()).filter((r) => r.rule === 'song'), 'the offer was not repeated').toHaveLength(1)
  })
})

test('the desk answers to the names the church gives it', async () => {
  const line = 'Projection, Psalm 23 verse 1.'
  await fresh()
  await say(line)
  expect(await liveRef()).toBeNull()

  await fresh({ deskWords: ['projection'] })
  await say(line)
  await expect.poll(liveRef, { timeout: 5000 }).toBe('Psalms 23:1')
})
