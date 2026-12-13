/**
 * Settings → Bible & AI → Detection and General: every control, driven the
 * way a person drives it.
 *
 * Speech comes from a stand-in transcription server, so detection runs the
 * real detector over real KJV text. A control is followed to what it changes:
 * the setting main holds, what the detector then finds in a fixed passage,
 * what the Bible screen shows, and what the search history holds.
 *
 * Texts used throughout:
 *   LOOSE  a paraphrase of John 3:16 (found at about 82)
 *   NEAR   John 3:16 as people quote it (found at 90 to 97)
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { defaultSettings } from '../../src/shared/defaults'
import { AUTO_LIVE_KINDS } from '../../src/shared/types'
import type { Detection, ProgramState } from '../../src/shared/types'
import { enter, flip, numberRow, openPage, rowOf, setting, switchRow, toast } from './settings-kit'

let h: Harness
let asr: FakeAsr

const LOOSE = 'God loved the world so much that he gave his only Son so that everyone who believes in him will not perish but have eternal life'
const NEAR = 'for God so loved the world that he gave his only begotten Son that whosoever believes in him should not perish but have everlasting life'
/** LOOSE cut in two where neither half alone is John 3:16. */
const FIRST_HALF = 'God loved the world so much that he gave'
const SECOND_HALF = 'his only Son so that everyone who believes in him will not perish but have eternal life'

/** The verses the detector finds in a text, asked of main directly. */
const found = async (text: string): Promise<string[]> => (await invoke<Detection[]>(h.page, 'transcribe:detect', text)).map((d) => d.ref)
/** The cards in the Detected panel. */
const cards = async (): Promise<string[]> => (await storeState<Detection[]>(h.page, 'detections')).map((d) => d.ref)
const history = async (): Promise<string[]> => (await storeState<Array<{ query: string }>>(h.page, 'chatEntries')).map((e) => e.query)
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

const fresh = (): Promise<void> =>
  h.page.evaluate(async () => {
    const store = (window as unknown as { __STORE__: { getState: () => { newTranscriptSession: () => Promise<void>; clearHistory: () => void } } }).__STORE__
    await store.getState().newTranscriptSession()
    store.getState().clearHistory()
  })
const say = (text: string): void => asr.say(text, true)

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url, silenceTimeout: 60, keepHistory: true } })
  await invoke(h.page, 'bible:buildIndex', 'KJV')
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
  // A second version, so naming one has somewhere to go.
  const file = join(mkdtempSync(join(tmpdir(), 'spec124-web-')), 'WEB.json')
  writeFileSync(
    file,
    JSON.stringify({
      translation: { id: 'WEB', name: 'World English Bible', language: 'en', copyright: 'Public domain.' },
      verses: [{ b: 43, c: 3, v: 16, t: 'For God so loved the world, that he gave his one and only Son.' }]
    })
  )
  await invoke(h.page, 'bible:importFile', [file])
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

/** Every test starts from the shipped Bible settings, on a page it opens itself. */
test.beforeEach(async () => {
  const bible = defaultSettings().bible
  await invoke(h.page, 'settings:patch', { bible: { paraphrase: bible.paraphrase, general: bible.general, defaultTranslation: 'KJV' } })
  await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setTranslation: (t: string) => Promise<void>; setAutoLive: (on: boolean) => void } } }).__STORE__.getState().setAutoLive(false))
  await invoke(h.page, 'program:clear')
  await fresh()
})

/* ------------------------------------------------------------ Detection */

test.describe('Detection', () => {
  test.beforeEach(async () => {
    await openPage(h, 'version')
    await openPage(h, 'bible', 'Detection')
    await expect(switchRow(h.page, 'Enable')).toBeVisible()
  })

  const slider = (): Locator => h.page.locator('input[type=range][title="Match threshold"]')
  const minimum = (): Locator => h.page.locator('input[title="Minimum phrase length"]')
  const maximum = (): Locator => h.page.locator('input[title="Maximum phrase length (0 = no limit)"]')
  const context = (): Locator => numberRow(h.page, 'Context lines', 0, 20)

  test('Enable turns loose-quote detection on and off, and locks the settings that depend on it', async () => {
    expect(await found(NEAR)).toContain('John 3:16')
    await flip(h.page, 'Enable')
    expect(await setting(h, 'bible.paraphrase.enabled')).toBe(false)
    for (const dependent of [slider(), switchRow(h.page, 'Strict matching'), minimum(), maximum(), context()]) await expect(dependent).toBeDisabled()
    expect(await found(NEAR), 'a loose quotation was found with detection off').toEqual([])

    await flip(h.page, 'Enable')
    expect(await setting(h, 'bible.paraphrase.enabled')).toBe(true)
    for (const dependent of [slider(), switchRow(h.page, 'Strict matching'), minimum(), maximum(), context()]) await expect(dependent).toBeEnabled()
    expect(await found(NEAR)).toContain('John 3:16')
  })

  test('Match threshold: the keyboard moves it, the read-out follows, and a higher bar finds less', async () => {
    await slider().focus()
    await h.page.keyboard.press('End')
    await expect(rowOf(h.page, 'Match threshold')).toContainText('100%')
    expect(await setting(h, 'bible.paraphrase.threshold')).toBe(100)
    expect(await found(NEAR), 'nothing scores 100, so nothing should be shown').toEqual([])

    for (let at = 99; at >= 90; at--) {
      await h.page.keyboard.press('ArrowLeft')
      await expect(rowOf(h.page, 'Match threshold')).toContainText(`${at}%`)
    }
    expect(await setting(h, 'bible.paraphrase.threshold')).toBe(90)
    expect(await found(NEAR), 'John 3:16 scores 97 and passes a bar of 90').toContain('John 3:16')

    await h.page.keyboard.press('Home')
    await expect(rowOf(h.page, 'Match threshold')).toContainText('0%')
    expect(await setting(h, 'bible.paraphrase.threshold')).toBe(0)
  })

  test('Strict matching turns on and off', async () => {
    // What it changes inside the detector is proved in tests/unit/paraphrase-strict.test.ts.
    expect(await setting(h, 'bible.paraphrase.strict')).toBe(true)
    await flip(h.page, 'Strict matching')
    expect(await setting(h, 'bible.paraphrase.strict')).toBe(false)
    await flip(h.page, 'Strict matching')
    expect(await setting(h, 'bible.paraphrase.strict')).toBe(true)
  })

  test('Phrase length (min): a longer minimum skips short quotations, and what is typed is capped at 100', async () => {
    expect(await found(LOOSE)).toContain('John 3:16')
    await enter(minimum(), '40')
    expect(await setting(h, 'bible.paraphrase.minChunkWords')).toBe(40)
    expect(await found(LOOSE), 'a 25-word quotation was read with 40 words the minimum').toEqual([])

    await enter(minimum(), '150')
    await expect(minimum()).toHaveValue('100')
    expect(await setting(h, 'bible.paraphrase.minChunkWords')).toBe(100)

    await enter(minimum(), '6')
    expect(await found(LOOSE)).toContain('John 3:16')
  })

  test('Phrase length (max): a short maximum cannot read a whole verse; typed values stop at 200', async () => {
    await enter(maximum(), '3')
    expect(await setting(h, 'bible.paraphrase.maxChunkWords')).toBe(3)
    expect(await found(LOOSE), 'a verse was read in pieces of three words').not.toContain('John 3:16')

    await enter(maximum(), '300')
    await expect(maximum()).toHaveValue('200')
    expect(await setting(h, 'bible.paraphrase.maxChunkWords')).toBe(200)

    await enter(maximum(), '0')
    expect(await setting(h, 'bible.paraphrase.maxChunkWords')).toBe(0)
    expect(await found(LOOSE)).toContain('John 3:16')
  })

  test('Phrase length: the minimum cannot pass the maximum, from either box', async () => {
    await enter(maximum(), '8')
    await enter(minimum(), '20')
    await expect(minimum()).toHaveValue('8')
    expect(await setting(h, 'bible.paraphrase.minChunkWords')).toBe(8)

    await enter(maximum(), '5')
    await expect(minimum()).toHaveValue('5')
    expect(await setting(h, 'bible.paraphrase.minChunkWords')).toBe(5)
    expect(await setting(h, 'bible.paraphrase.maxChunkWords')).toBe(5)
  })

  test('Phrase length: text that is not a number puts the saved value back', async () => {
    await minimum().fill('abc')
    await minimum().press('Enter')
    await expect(minimum()).toHaveValue('6')
    expect(await setting(h, 'bible.paraphrase.minChunkWords')).toBe(6)
  })

  test('Context lines: capped at 20; none reads each line alone, three join a quotation split by a pause', async () => {
    await enter(context(), '25')
    expect(await setting(h, 'bible.paraphrase.priorChunks')).toBe(20)

    await enter(context(), '0')
    expect(await setting(h, 'bible.paraphrase.priorChunks')).toBe(0)
    await fresh()
    say(FIRST_HALF)
    await h.page.waitForTimeout(1800)
    say(SECOND_HALF)
    await h.page.waitForTimeout(3500)
    expect(await cards(), 'the second half alone was taken for John 3:16').not.toContain('John 3:16')

    await enter(context(), '3')
    expect(await setting(h, 'bible.paraphrase.priorChunks')).toBe(3)
    await fresh()
    say(FIRST_HALF)
    await h.page.waitForTimeout(1800)
    say(SECOND_HALF)
    await expect.poll(cards, { timeout: 10_000, message: 'the two halves were not joined' }).toContain('John 3:16')
  })

  test('Switch to a version the preacher names: on moves to it, off stays where it is', async () => {
    const translation = (): Promise<string> => storeState<string>(h.page, 'translation')
    expect(await translation()).toBe('KJV')

    await flip(h.page, 'Switch to a version the preacher names')
    expect(await setting(h, 'bible.general.followNamedVersion')).toBe(false)
    await fresh()
    say('Let us read it from the World English Bible.')
    await h.page.waitForTimeout(3000)
    expect(await translation(), 'the version changed with the setting off').toBe('KJV')

    await flip(h.page, 'Switch to a version the preacher names')
    expect(await setting(h, 'bible.general.followNamedVersion')).toBe(true)
    await fresh()
    say('Let us read it from the World English Bible.')
    await expect.poll(translation, { timeout: 10_000 }).toBe('WEB')
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setTranslation: (t: string) => Promise<void> } } }).__STORE__.getState().setTranslation('KJV'))
  })
})

/* -------------------------------------------------------------- General */

test.describe('General', () => {
  test.beforeEach(async () => {
    await openPage(h, 'version')
    await openPage(h, 'bible', 'General')
    await expect(switchRow(h.page, 'Hover preview on verse buttons')).toBeVisible()
  })

  const chip = (label: string): Locator => h.page.locator('button[aria-pressed]').filter({ hasText: new RegExp(`^${label}$`) })

  test('Auto live sends: each chip adds or takes out its kind', async () => {
    for (const { kind, label } of AUTO_LIVE_KINDS) {
      const was = (await setting<string[]>(h, 'bible.general.autoLiveKinds')).includes(kind)
      await expect(chip(label)).toHaveAttribute('aria-pressed', String(was))
      await chip(label).click()
      await expect(chip(label)).toHaveAttribute('aria-pressed', String(!was))
      expect((await setting<string[]>(h, 'bible.general.autoLiveKinds')).includes(kind)).toBe(!was)
      await chip(label).click()
      await expect(chip(label)).toHaveAttribute('aria-pressed', String(was))
      expect((await setting<string[]>(h, 'bible.general.autoLiveKinds')).includes(kind)).toBe(was)
    }
  })

  test('Auto live sends: Verses off keeps a spoken reference off the screens, on sends it', async () => {
    await invoke(h.page, 'program:setupScreens').catch(() => undefined)
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } } }).__STORE__.getState().setAutoLive(true))

    await chip('Verses').click()
    await expect(chip('Verses')).toHaveAttribute('aria-pressed', 'false')
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    await h.page.waitForTimeout(1200)
    expect((await program()).content, 'a verse went up with Verses switched off').toBeNull()

    await chip('Verses').click()
    await expect(chip('Verses')).toHaveAttribute('aria-pressed', 'true')
    await fresh()
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(async () => (await program()).content?.type, { timeout: 10_000 }).toBe('scripture')
  })

  test('Add detections to the search history when found: on adds from any screen, off adds nothing', async () => {
    // The Settings screen is open: the history is kept whatever screen is showing.
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(history, { timeout: 10_000 }).toContain('Romans 8:28')

    await flip(h.page, 'Add detections to the search history when found')
    expect(await setting(h, 'bible.general.addDetectedToHistory')).toBe(false)
    await fresh()
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    await h.page.waitForTimeout(500)
    expect(await history()).toEqual([])
  })

  test('Add detections to the search history when found: the session still keeps them when it is off', async () => {
    await flip(h.page, 'Add detections to the search history when found')
    expect(await setting(h, 'bible.general.addDetectedToHistory')).toBe(false)
    const session = await invoke<{ id: string }>(h.page, 'transcribe:newSession')
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect
      .poll(async () => ((await invoke<{ detections: Detection[] } | null>(h.page, 'transcribe:session', session.id))?.detections ?? []).map((d) => d.ref), { timeout: 10_000 })
      .toContain('Romans 8:28')
  })

  test('Add detections to the search history when sent live: Auto live adds the verse it sent', async () => {
    // Two different verses: the app will not auto live the same reference twice within its own 120s window.
    await flip(h.page, 'Add detections to the search history when found')
    expect(await setting(h, 'bible.general.addDetectedToHistory')).toBe(false)
    await invoke(h.page, 'program:setupScreens').catch(() => undefined)
    await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setAutoLive: (on: boolean) => void } } }).__STORE__.getState().setAutoLive(true))

    await flip(h.page, 'Add detections to the search history when sent live')
    expect(await setting(h, 'bible.general.addDetectedToChatOnGoLive')).toBe(false)
    say('Turn with me to Philippians chapter 4 verse 13.')
    await expect.poll(async () => (await program()).content?.type, { timeout: 10_000 }).toBe('scripture')
    await h.page.waitForTimeout(500)
    expect(await history(), 'the verse was added with the switch off').toEqual([])

    await flip(h.page, 'Add detections to the search history when sent live')
    expect(await setting(h, 'bible.general.addDetectedToChatOnGoLive')).toBe(true)
    await invoke(h.page, 'program:clear')
    await fresh()
    say('Turn with me to Joshua chapter 1 verse 9.')
    await expect.poll(history, { timeout: 10_000 }).toContain('Joshua 1:9')
  })

  test('Hover preview on verse buttons: on shows the verse as a tooltip, off shows the hint', async () => {
    const card = h.page.locator('article[title^="Genesis 1:1 "]').first()
    await flip(h.page, 'Hover preview on verse buttons')
    expect(await setting(h, 'bible.general.hoverPreview')).toBe(false)
    await goTo(h.page, 'bible')
    await expect(card).toHaveAttribute('title', /^Genesis 1:1 · click to go live/)

    await openPage(h, 'bible', 'General')
    await flip(h.page, 'Hover preview on verse buttons')
    expect(await setting(h, 'bible.general.hoverPreview')).toBe(true)
    await goTo(h.page, 'bible')
    await expect(card).toHaveAttribute('title', /^Genesis 1:1 — In the beginning/)
  })

  test('Follow live verse in Bible tab: on moves the browser to the verse that went live, off leaves it', async () => {
    const live = async (ref: string): Promise<void> => {
      const [parsed] = await invoke<Array<{ book: number; chapter: number; verse: number }>>(h.page, 'bible:parseRef', ref)
      const verses = await invoke(h.page, 'bible:verses', 'KJV', parsed)
      await invoke(h.page, 'program:show', { type: 'scripture', verses, ref, translation: 'KJV' })
    }
    const reference = (): Promise<string> => storeState<string>(h.page, 'bibleRef')

    await flip(h.page, 'Follow live verse in Bible tab')
    expect(await setting(h, 'bible.general.followLiveInBibleTab')).toBe(false)
    await goTo(h.page, 'bible')
    await h.page.getByLabel('Bible reference').fill('Genesis 1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(reference).toBe('Genesis 1')
    await live('Matthew 19:26')
    await h.page.waitForTimeout(800)
    expect(await reference(), 'the browser followed with following off').toBe('Genesis 1')

    await openPage(h, 'bible', 'General')
    await flip(h.page, 'Follow live verse in Bible tab')
    expect(await setting(h, 'bible.general.followLiveInBibleTab')).toBe(true)
    await goTo(h.page, 'bible')
    await live('Psalm 23:1')
    await expect.poll(reference, { timeout: 8000 }).toBe('Psalms 23:1')
    await invoke(h.page, 'program:clear')
  })

  test('Go live on Enter key: off needs Shift, on goes live at once', async () => {
    await flip(h.page, 'Go live on Enter key')
    expect(await setting(h, 'bible.general.goLiveOnEnter')).toBe(false)
    await goTo(h.page, 'bible')
    await h.page.getByLabel('Bible reference').fill('Psalm 23:1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<unknown[]>(h.page, 'chapterVerses')).length).toBe(6)
    const list = h.page.getByRole('group', { name: /arrow keys move/i })
    await list.focus()
    await list.press('Enter')
    await h.page.waitForTimeout(500)
    expect((await program()).content, 'Enter went live with the switch off').toBeNull()
    await list.press('Shift+Enter')
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    await invoke(h.page, 'program:clear')

    await openPage(h, 'bible', 'General')
    await flip(h.page, 'Go live on Enter key')
    expect(await setting(h, 'bible.general.goLiveOnEnter')).toBe(true)
    await goTo(h.page, 'bible')
    await list.focus()
    await list.press('Enter')
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    await invoke(h.page, 'program:clear')
  })

  test('Open Bible tab on go live: on opens the chapter of a detected verse that goes live, off stays on Chat', async () => {
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    const goLive = async (): Promise<void> => {
      await h.page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { setVerseTab: (t: string) => void } } }).__STORE__.getState().setVerseTab('chat'))
      await h.page.locator('[title*="Romans 8:28 · direct quote"]').first().click()
      await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    }

    await flip(h.page, 'Open Bible tab on go live')
    expect(await setting(h, 'bible.general.openBibleOnGoLive')).toBe(false)
    await goTo(h.page, 'bible')
    await goLive()
    await h.page.waitForTimeout(600)
    expect(await storeState<string>(h.page, 'verseTab'), 'it opened the Bible tab with the switch off').toBe('chat')
    await invoke(h.page, 'program:clear')

    await openPage(h, 'bible', 'General')
    await flip(h.page, 'Open Bible tab on go live')
    expect(await setting(h, 'bible.general.openBibleOnGoLive')).toBe(true)
    await goTo(h.page, 'bible')
    await goLive()
    await expect.poll(() => storeState<string>(h.page, 'verseTab')).toBe('bible')
    await invoke(h.page, 'program:clear')
  })

  test('Follow new detections: on scrolls the Detected panel to the newest card, off leaves it', async () => {
    const refs = ['Genesis 1:1', 'Exodus 20:3', 'Psalm 23:1', 'Proverbs 3:5', 'Isaiah 40:31', 'Jeremiah 29:11', 'Matthew 5:9', 'Mark 16:15', 'Luke 1:37', 'John 14:6', 'Acts 1:8', 'Romans 12:2', 'Galatians 5:22', 'Ephesians 2:8', 'Hebrews 11:1']
    // Off first, then on: the switch starts off and is turned on by the click.
    for (const follow of [false, true]) {
      await openPage(h, 'bible', 'General')
      const on = (await switchRow(h.page, 'Follow new detections').getAttribute('title'))?.endsWith('on')
      if (on !== follow) await flip(h.page, 'Follow new detections')
      expect(await setting(h, 'bible.general.followNewDetections')).toBe(follow)
      await goTo(h.page, 'bible')
      await fresh()
      for (const ref of refs) {
        say(`Please turn to ${ref.replace(':', ' verse ')}.`)
        await h.page.waitForTimeout(700)
      }
      await expect.poll(async () => (await cards()).length, { timeout: 10_000 }).toBeGreaterThanOrEqual(refs.length - 1)
      // The last one too: settled words that end on a verse wait up to four seconds for the words after them (detect.ts TAIL_HOLD_MS), so the card itself is waited for.
      await expect.poll(cards, { timeout: 10_000 }).toContain('Hebrews 11:1')
      const body = h.page.locator('[class*="detBody"]').first()
      await body.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
      await h.page.waitForTimeout(300)
      expect(await body.evaluate((el) => el.scrollTop), 'the list is long enough to scroll').toBeGreaterThan(0)
      say('And now turn to Revelation 21 verse 4.')
      await expect.poll(cards, { timeout: 8_000 }).toContain('Revelation 21:4')
      const scrolled = (): Promise<number> => body.evaluate((el) => el.scrollTop)
      if (follow) await expect.poll(scrolled, { message: 'it did not follow the new detection' }).toBe(0)
      else {
        await h.page.waitForTimeout(1000)
        expect(await scrolled(), 'it scrolled with following off').toBeGreaterThan(0)
      }
    }
  })

  test('Direct reference color: a whole hex colour is saved in lower case and paints the card', async () => {
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    const hex = h.page.locator('input[title="Direct reference color"]:not([type=color])')
    await hex.fill('#123ABC')
    await expect.poll(() => setting(h, 'bible.general.directColor')).toBe('#123abc')
    await goTo(h.page, 'bible')
    await expect(h.page.locator('[title*="Romans 8:28 · direct quote"] span[aria-hidden]').first()).toHaveCSS('background-color', 'rgb(18, 58, 188)')
  })

  test('Direct reference color: a half-typed colour is not saved, and leaving the box puts the saved one back', async () => {
    const hex = h.page.locator('input[title="Direct reference color"]:not([type=color])')
    const saved = await setting<string>(h, 'bible.general.directColor')
    await hex.fill('#12')
    await h.page.waitForTimeout(400)
    expect(await setting(h, 'bible.general.directColor')).toBe(saved)
    await hex.press('Tab')
    await expect(hex).toHaveValue(saved)

    await hex.fill('green')
    await hex.press('Tab')
    await expect(hex).toHaveValue(saved)
    expect(await setting(h, 'bible.general.directColor')).toBe(saved)
  })

  test('Paraphrase reference color: the colour picker saves, and a loose quotation card wears it', async () => {
    say(NEAR)
    await expect.poll(cards, { timeout: 10_000 }).toContain('John 3:16')
    const picker = h.page.locator('input[title="Paraphrase reference color"][type=color]')
    await picker.fill('#336699')
    await expect.poll(() => setting(h, 'bible.general.paraphraseColor')).toBe('#336699')
    await expect(h.page.locator('input[title="Paraphrase reference color"]:not([type=color])')).toHaveValue('#336699')
    await goTo(h.page, 'bible')
    await expect(h.page.locator('[title*="John 3:16 · paraphrase"] span[aria-hidden]').first()).toHaveCSS('background-color', 'rgb(51, 102, 153)')
  })

  test('the other labels read as they do in the app', async () => {
    for (const label of ['Follow new detections', 'Add detections to the search history when found', 'Add detections to the search history when sent live', 'Follow live verse in Bible tab', 'Open Bible tab on go live', 'Go live on Enter key', 'Hover preview on verse buttons']) {
      await expect(switchRow(h.page, label), label).toBeVisible()
    }
    await expect(toast(h.page, /./)).toHaveCount(0)
  })
})
