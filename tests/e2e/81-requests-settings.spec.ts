/**
 * Requests from the room, through the real pipeline.
 *
 * The request layer is tested rule by rule in tests/unit; what those tests
 * cannot say is whether the setting reaches it. Here the words arrive from a
 * speech server the way a recogniser's would, and the effect is seen on the
 * operator's strip and the screens: the three modes, and each kind of request
 * it listens for.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { HeardRequest, ProgramState, RequestMode, ServiceItem } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr
let deck: ServiceItem

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const liveRef = async (): Promise<string | null> => ((await program()).content as { ref?: string } | null)?.ref ?? null
const liveIndex = async (): Promise<number | undefined> =>
  ((await program()).content as { slideIndex?: number } | null)?.slideIndex
const requests = (): Promise<HeardRequest[]> => storeState<HeardRequest[]>(h.page, 'requests')

/** A clean session with this mode. */
const fresh = async (mode: RequestMode = 'act'): Promise<void> => {
  await invoke(h.page, 'settings:patch', { voice: { requests: { mode } } })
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
    await fresh('off')
    await say(ASK)
    expect(await heard()).toEqual([])
    expect(await liveRef()).toBeNull()
  })

  test('suggest offers it to the operator and leaves the screens alone', async () => {
    await fresh('suggest')
    await say(ASK)
    await expect.poll(async () => (await heard())[0]?.decision, { timeout: 5000 }).toBe('offered')
    expect(await liveRef()).toBeNull()
  })

  test('act puts the passage up', async () => {
    await fresh('act')
    await say(ASK)
    await expect.poll(async () => (await heard())[0]?.decision, { timeout: 5000 }).toBe('acted')
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
  })
})

test.describe('what it listens for', () => {
  test('the next slide of the deck that is live', async () => {
    await fresh()
    await h.page.evaluate((id) => {
      const s = (window as unknown as { __STORE__: { getState: () => { setActiveItem: (x: string) => void; goLiveSlide: (x: string, i: number) => Promise<void> } } }).__STORE__.getState()
      s.setActiveItem(id)
      void s.goLiveSlide(id, 0)
    }, deck.id)
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(0)
    await say('Next slide please.')
    await expect.poll(liveIndex, { timeout: 5000 }).toBe(1)
  })

  test('keeping a verse up', async () => {
    await fresh()
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Keep it on the screen.')
    await expect.poll(async () => (await heard()).find((r) => r.rule === 'hold')?.decision, { timeout: 5000 }).toBe('acted')
  })

  test('taking the verse down is not one: the room asking for it changes nothing', async () => {
    await fresh()
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await h.page.waitForTimeout(6500)
    await say('Take the verse off the screen please.')
    expect(await liveRef()).toBe('John 3:16')
  })

  test('nor is a number said alone, which is the reader', async () => {
    await fresh()
    await say('Media, can you please give us John chapter 3 verse 16 to 17.')
    await expect.poll(liveRef, { timeout: 5000 }).toMatch(/^John 3:16/)
    await h.page.waitForTimeout(6500)
    await say('Verse 18.')
    await h.page.waitForTimeout(1000)
    expect(await liveRef()).toMatch(/^John 3:16/)
  })

  test('a version nobody has installed is reported', async () => {
    await fresh()
    await say(ASK)
    await expect.poll(liveRef, { timeout: 5000 }).toBe('John 3:16')
    await say('Can you give us that in the NLT please.')
    await expect.poll(async () => (await heard()).some((r) => r.rule === 'translation'), { timeout: 5000 }).toBe(true)
  })

  test('a song asked of the band reaches the strip, and never the screens', async () => {
    // Even in act mode: a song is the band's to start, so it is only offered.
    await fresh()
    await say('Can the choir please give us Way Maker.')
    await expect
      .poll(async () => (await heard()).find((r) => r.rule === 'song')?.decision, { timeout: 5000 })
      .toBe('offered')
    expect((await heard()).find((r) => r.rule === 'song')?.target).toMatch(/way maker/i)
    expect(await liveRef(), 'nothing went to the screens').toBeNull()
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
    await fresh('suggest')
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
