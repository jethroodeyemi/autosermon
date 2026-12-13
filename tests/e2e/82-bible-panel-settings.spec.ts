/**
 * The Bible panel's settings, each seen doing what the settings page says.
 *
 * None of these was ever changed by a test: the two colours that tell a verse
 * the preacher cited from one the app matched to a quotation, the hover
 * preview, following new detections, the shortest quotation the matcher reads,
 * and the chapter the reader reopens at.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { Detection, Settings } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

const patch = (p: unknown): Promise<unknown> => invoke(h.page, 'settings:patch', p)
const detections = (): Promise<Detection[]> => storeState<Detection[]>(h.page, 'detections')
const newSession = (): Promise<void> =>
  h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { newTranscriptSession: () => Promise<void> } } }).__STORE__
      .getState()
      .newTranscriptSession()
  )
const say = async (text: string, wait = 3000): Promise<void> => {
  asr.say(text, true)
  await h.page.waitForTimeout(wait)
}

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await patch({ transcription: { mode: 'remote', remoteUrl: asr.url }, bible: { paraphrase: { mode: 'offline' } } })
  await invoke(h.page, 'bible:buildIndex', 'KJV').catch(() => undefined)
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
  await goTo(h.page, 'bible')
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

test('a cited verse and a matched quotation wear the colours the settings give them', async () => {
  const general = (await storeState<Settings>(h.page, 'settings')).bible.general
  await patch({ bible: { general: { ...general, directColor: '#123456', paraphraseColor: '#654321' } } })
  const rule = (title: string) => h.page.locator(`[title*="${title}"] span[aria-hidden]`).first()
  await newSession()
  await say('Turn with me to Romans chapter 8 verse 28.')
  await expect(rule('Romans 8:28 · direct quote')).toHaveCSS('background-color', 'rgb(18, 52, 86)')
  // A session of its own: while a citation is in the window, the words after
  // it are the passage being read, and quotations are not looked for.
  await newSession()
  await say('For God so loved the world that he gave his only begotten Son, that whosoever believeth in him should not perish.', 5000)
  await expect(rule('John 3:16 · paraphrase')).toHaveCSS('background-color', 'rgb(101, 67, 33)')
})

test('the hover preview shows the verse on a verse card, or the hint when it is off', async () => {
  const general = (await storeState<Settings>(h.page, 'settings')).bible.general
  const card = h.page.locator('article[title^="Genesis 1:1 "]').first()
  await patch({ bible: { general: { ...general, hoverPreview: true } } })
  await expect(card).toHaveAttribute('title', /^Genesis 1:1 — In the beginning/)
  await patch({ bible: { general: { ...general, hoverPreview: false } } })
  await expect(card).toHaveAttribute('title', /^Genesis 1:1 · click to go live/)
})

test('following new detections brings the newest to the top, and only when it is on', async () => {
  const general = (await storeState<Settings>(h.page, 'settings')).bible.general
  const refs = ['Genesis 1:1', 'Exodus 20:3', 'Psalm 23:1', 'Proverbs 3:5', 'Isaiah 40:31', 'Jeremiah 29:11', 'Matthew 5:9', 'Mark 16:15', 'Luke 1:37', 'John 14:6', 'Acts 1:8', 'Romans 12:2', 'Galatians 5:22', 'Ephesians 2:8', 'Hebrews 11:1']
  for (const follow of [false, true]) {
    await patch({ bible: { general: { ...general, followNewDetections: follow } } })
    await newSession()
    for (const ref of refs) await say(`Please turn to ${ref.replace(':', ' verse ')}.`, 700)
    await expect.poll(async () => (await detections()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(refs.length - 1)
    // The last one too: settled words that end on a verse wait up to four seconds for the words after them (detect.ts TAIL_HOLD_MS), so the card itself is waited for.
    const refsUp = async (): Promise<string[]> => (await detections()).map((d) => d.ref)
    await expect.poll(refsUp, { timeout: 10_000 }).toContain('Hebrews 11:1')
    const body = h.page.locator('[class*="detBody"]').first()
    await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await h.page.waitForTimeout(300)
    const before = await body.evaluate((el) => el.scrollTop)
    expect(before, 'the list is long enough to scroll').toBeGreaterThan(0)
    await say('And now turn to Revelation 21 verse 4.', 0)
    await expect.poll(refsUp, { timeout: 8_000 }).toContain('Revelation 21:4')
    const scrolled = (): Promise<number> => body.evaluate((el) => el.scrollTop)
    if (follow) await expect.poll(scrolled, { message: 'it did not follow the new detection' }).toBe(0)
    else {
      await h.page.waitForTimeout(1000)
      expect(await scrolled(), 'it scrolled although following is off').toBeGreaterThan(0)
    }
  }
})

test('the shortest quotation the matcher reads is the setting', async () => {
  const paraphrase = (await storeState<Settings>(h.page, 'settings')).bible.paraphrase
  const quote = 'I can do all things through Christ which strengtheneth me.'
  const matched = async (): Promise<boolean> => (await detections()).some((d) => d.kind === 'paraphrase' && d.ref === 'Philippians 4:13')
  await patch({ bible: { paraphrase: { ...paraphrase, minChunkWords: 6 } } })
  await newSession()
  await say(quote, 5000)
  expect(await matched(), 'a ten-word quotation was not matched at the default').toBe(true)

  await patch({ bible: { paraphrase: { ...paraphrase, minChunkWords: 20 } } })
  await newSession()
  await say(quote, 5000)
  expect(await matched(), 'a ten-word quotation was matched with twenty words the minimum').toBe(false)
  await patch({ bible: { paraphrase } })
})

test('the longest piece the matcher reads is the setting', async () => {
  /*
   * A short quotation inside a long sentence. At the default the matcher asks
   * about it in eight-, fourteen- and twenty-two-word pieces and Psalm 121:2
   * stands out at 91; asked about as one sixty-word piece it is drowned by the
   * words around it and nothing is found. Measured in the tier-2 harness first
   * (tests/asr/zz-t2-chunks.mjs).
   */
  const paraphrase = (await storeState<Settings>(h.page, 'settings')).bible.paraphrase
  const sentence =
    'when everything around you is shaking and you do not know where to turn and the doctor has spoken and the bank has written, remember my help comes from the Lord who made heaven and earth and he has never failed his people in any generation before us'
  const matched = async (): Promise<boolean> =>
    (await detections()).some((d) => d.kind === 'paraphrase' && d.ref === 'Psalms 121:2')

  await patch({ bible: { paraphrase: { ...paraphrase, maxChunkWords: 0 } } })
  await newSession()
  await say(sentence, 5000)
  expect(await matched(), 'the quotation was not found at the default, which asks in verse-sized pieces').toBe(true)

  await patch({ bible: { paraphrase: { ...paraphrase, maxChunkWords: 60 } } })
  await newSession()
  await say(sentence, 5000)
  expect(await matched(), 'one sixty-word piece should drown a seven-word quotation').toBe(false)
  await patch({ bible: { paraphrase } })
})

test('earlier chunks go along with the newest, as many as the setting says', async () => {
  /*
   * A quotation cut in half by a pause: "the Lord is my shepherd", then "I
   * shall not want". Neither half is long enough to be asked about alone; with
   * the earlier chunk sent along they are Psalm 23:1 at 100.
   */
  const paraphrase = (await storeState<Settings>(h.page, 'settings')).bible.paraphrase
  const transcription = (await storeState<Settings>(h.page, 'settings')).transcription
  // A one-second pause ends a paragraph, so each half arrives on its own.
  await patch({ transcription: { silenceTimeout: 1 } })
  const psalm = async (): Promise<boolean> => (await detections()).some((d) => d.ref === 'Psalms 23:1')

  for (const [priorChunks, found] of [[3, true], [0, false]] as const) {
    await patch({ bible: { paraphrase: { ...paraphrase, priorChunks } } })
    await newSession()
    await say('the Lord is my shepherd', 2500)
    await say('I shall not want', 5000)
    expect(await psalm(), `with ${priorChunks} earlier chunks`).toBe(found)
  }
  await patch({ bible: { paraphrase }, transcription: { silenceTimeout: transcription.silenceTimeout } })
})

test('the reader reopens at the chapter it was left on', async () => {
  await invoke(h.page, 'settings:patch', { bible: { lastChapter: 'Psalms 23' } })
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await goTo(h.page, 'bible')
  await expect(h.page.locator('article[title^="Psalms 23:1 "]').first()).toBeVisible({ timeout: 10_000 })
})
