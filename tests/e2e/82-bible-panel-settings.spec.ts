/**
 * The Bible panel, seen doing what it always does now.
 *
 * Each of these was a setting nobody had a reason to change: the two colours
 * that tell a verse the preacher cited from one the app matched to a
 * quotation, the tooltip on a verse card, whether a new detection scrolls the
 * list, and how a quotation is cut up to be matched.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { Detection } from '../../src/shared/types'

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
  await patch({ transcription: { mode: 'remote', remoteUrl: asr.url } })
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

test('a cited verse is green and a matched quotation orange', async () => {
  const rule = (title: string) => h.page.locator(`[title*="${title}"] span[aria-hidden]`).first()
  await newSession()
  await say('Turn with me to Romans chapter 8 verse 28.')
  await expect(rule('Romans 8:28 · direct quote')).toHaveCSS('background-color', 'rgb(34, 197, 94)')
  // A session of its own: while a citation is in the window, the words after
  // it are the passage being read, and quotations are not looked for.
  await newSession()
  await say('For God so loved the world that he gave his only begotten Son, that whosoever believeth in him should not perish.', 5000)
  await expect(rule('John 3:16 · paraphrase')).toHaveCSS('background-color', 'rgb(249, 115, 22)')
})

test('a verse card shows its verse when the pointer rests on it', async () => {
  await expect(h.page.locator('article[title^="Genesis 1:1 "]').first()).toHaveAttribute('title', /^Genesis 1:1 — In the beginning/)
})

test('a new detection does not scroll a list the operator is reading', async () => {
  const refs = ['Genesis 1:1', 'Exodus 20:3', 'Psalm 23:1', 'Proverbs 3:5', 'Isaiah 40:31', 'Jeremiah 29:11', 'Matthew 5:9', 'Mark 16:15', 'Luke 1:37', 'John 14:6', 'Acts 1:8', 'Romans 12:2', 'Galatians 5:22', 'Ephesians 2:8', 'Hebrews 11:1']
  await newSession()
  for (const ref of refs) await say(`Please turn to ${ref.replace(':', ' verse ')}.`, 700)
  await expect.poll(async () => (await detections()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(refs.length - 1)
  // The last one too: settled words that end on a verse wait up to four seconds for the words after them (detect.ts TAIL_HOLD_MS), so the card itself is waited for.
  const refsUp = async (): Promise<string[]> => (await detections()).map((d) => d.ref)
  await expect.poll(refsUp, { timeout: 10_000 }).toContain('Hebrews 11:1')
  const body = h.page.locator('[class*="detBody"]').first()
  await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  await h.page.waitForTimeout(300)
  expect(await body.evaluate((el) => el.scrollTop), 'the list is long enough to scroll').toBeGreaterThan(0)
  await say('And now turn to Revelation 21 verse 4.', 0)
  await expect.poll(refsUp, { timeout: 8_000 }).toContain('Revelation 21:4')
  await h.page.waitForTimeout(1000)
  expect(await body.evaluate((el) => el.scrollTop), 'it scrolled away from the card being read').toBeGreaterThan(0)
})

test('a ten-word quotation is matched, and a short one inside a long sentence', async () => {
  /*
   * The matcher asks about a sentence in eight-, fourteen- and
   * twenty-two-word pieces, where Psalm 121:2 stands out at 91; asked about as
   * one sixty-word piece it is drowned by the words around it.
   */
  const matched = async (ref: string): Promise<boolean> => (await detections()).some((d) => d.kind === 'paraphrase' && d.ref === ref)
  await newSession()
  await say('I can do all things through Christ which strengtheneth me.', 5000)
  expect(await matched('Philippians 4:13')).toBe(true)

  await newSession()
  await say(
    'when everything around you is shaking and you do not know where to turn and the doctor has spoken and the bank has written, remember my help comes from the Lord who made heaven and earth and he has never failed his people in any generation before us',
    5000
  )
  expect(await matched('Psalms 121:2')).toBe(true)
})

test('a quotation cut in half by a pause is still found', async () => {
  /*
   * "The Lord is my shepherd", then "I shall not want". Neither half is long
   * enough to be asked about alone; with the earlier words sent along they are
   * Psalm 23:1 at 100. Eight seconds of quiet end a paragraph, so each half
   * arrives in one of its own.
   */
  await newSession()
  await say('the Lord is my shepherd', 9500)
  await say('I shall not want', 5000)
  expect((await detections()).some((d) => d.ref === 'Psalms 23:1')).toBe(true)
})

test('the reader reopens at the chapter it was left on', async () => {
  await invoke(h.page, 'settings:patch', { bible: { lastChapter: 'Psalms 23' } })
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 30_000 })
  await goTo(h.page, 'bible')
  await expect(h.page.locator('article[title^="Psalms 23:1 "]').first()).toBeVisible({ timeout: 10_000 })
})
