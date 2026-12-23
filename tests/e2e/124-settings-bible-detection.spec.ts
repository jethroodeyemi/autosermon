/**
 * Settings → Bible & AI → Detection and General: every control, driven the
 * way a person drives it.
 *
 * Speech comes from a stand-in transcription server, so detection runs the
 * real detector over real KJV text. A control is followed to what it changes:
 * the setting main holds, what the detector then finds in a fixed passage,
 * what the Bible screen shows, and what the search history holds. What the
 * Bible screen does without a setting (follow the live verse, Enter sends) is
 * at the end.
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
import { AUTO_LIVE_SETTING_KINDS } from '../../src/shared/types'
import type { Detection, ProgramState } from '../../src/shared/types'
import { flip, openPage, rowOf, setting, switchRow } from './settings-kit'

let h: Harness
let asr: FakeAsr

const LOOSE = 'God loved the world so much that he gave his only Son so that everyone who believes in him will not perish but have eternal life'
const NEAR = 'for God so loved the world that he gave his only begotten Son that whosoever believes in him should not perish but have everlasting life'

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
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url, keepHistory: true } })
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

  test('Enable turns loose-quote detection on and off, and locks the threshold with it', async () => {
    expect(await found(NEAR)).toContain('John 3:16')
    await flip(h.page, 'Enable')
    expect(await setting(h, 'bible.paraphrase.enabled')).toBe(false)
    await expect(slider()).toBeDisabled()
    expect(await found(NEAR), 'a loose quotation was found with detection off').toEqual([])

    await flip(h.page, 'Enable')
    expect(await setting(h, 'bible.paraphrase.enabled')).toBe(true)
    await expect(slider()).toBeEnabled()
    expect(await found(NEAR)).toContain('John 3:16')
    expect(await found(LOOSE), 'a paraphrase counts too').toContain('John 3:16')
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
    await expect(switchRow(h.page, 'Show translation')).toBeVisible()
  })

  const chip = (label: string): Locator => h.page.locator('button[aria-pressed]').filter({ hasText: new RegExp(`^${label}$`) })

  test('Auto live sends: each chip adds or takes out its kind', async () => {
    // The slides a session is linked to go up without a choice here.
    await expect(chip('Slides')).toHaveCount(0)
    for (const { kind, label } of AUTO_LIVE_SETTING_KINDS) {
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

  test('Follow songs outside the session, Verse numbers and Show translation are saved', async () => {
    for (const [label, key] of [['Follow songs outside the session', 'followOutsideSession'], ['Show translation', 'showTranslation']] as const) {
      const was = await setting<boolean>(h, `bible.general.${key}`)
      await flip(h.page, label)
      expect(await setting(h, `bible.general.${key}`)).toBe(!was)
      await flip(h.page, label)
      expect(await setting(h, `bible.general.${key}`)).toBe(was)
    }
    for (const [label, value] of [['Inline', 'inline'], ['Hidden', 'hidden'], ['Superscript', 'superscript']] as const) {
      await h.page.getByRole('tab', { name: label, exact: true }).click()
      await expect.poll(() => setting(h, 'bible.general.verseNumbers')).toBe(value)
    }
  })
})

/* ------------------------------------------- the Bible screen, no setting */

test.describe('The Bible screen', () => {
  test('a verse heard is added to the search history from any screen, and to the session', async () => {
    // The Settings screen is open: the history is kept whatever screen is showing.
    await openPage(h, 'bible', 'General')
    const session = await invoke<{ id: string }>(h.page, 'transcribe:newSession')
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(history, { timeout: 10_000 }).toContain('Romans 8:28')
    await expect
      .poll(async () => ((await invoke<{ detections: Detection[] } | null>(h.page, 'transcribe:session', session.id))?.detections ?? []).map((d) => d.ref), { timeout: 10_000 })
      .toContain('Romans 8:28')
  })

  test('verse buttons show the verse as a tooltip', async () => {
    await goTo(h.page, 'bible')
    await h.page.getByLabel('Bible reference').fill('Genesis 1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect(h.page.locator('article[title^="Genesis 1:1 "]').first()).toHaveAttribute('title', /^Genesis 1:1 — In the beginning/)
  })

  test('the chapter browser follows the verse that goes live', async () => {
    const live = async (ref: string): Promise<void> => {
      const [parsed] = await invoke<Array<{ book: number; chapter: number; verse: number }>>(h.page, 'bible:parseRef', ref)
      const verses = await invoke(h.page, 'bible:verses', 'KJV', parsed)
      await invoke(h.page, 'program:show', { type: 'scripture', verses, ref, translation: 'KJV' })
    }
    const reference = (): Promise<string> => storeState<string>(h.page, 'bibleRef')

    await goTo(h.page, 'bible')
    await h.page.getByLabel('Bible reference').fill('Genesis 1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(reference).toBe('Genesis 1')
    await live('Psalm 23:1')
    await expect.poll(reference, { timeout: 8000 }).toBe('Psalms 23:1')
    await invoke(h.page, 'program:clear')
  })

  test('Enter sends the verse chosen in the chapter', async () => {
    await goTo(h.page, 'bible')
    await h.page.getByLabel('Bible reference').fill('Psalm 23:1')
    await h.page.getByRole('button', { name: 'Load' }).click()
    await expect.poll(async () => (await storeState<unknown[]>(h.page, 'chapterVerses')).length).toBe(6)
    const list = h.page.getByRole('group', { name: /arrow keys move/i })
    await list.focus()
    await list.press('Enter')
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    await invoke(h.page, 'program:clear')
  })

  test('sending a detected verse opens its chapter and adds it to the search history', async () => {
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    await goTo(h.page, 'bible')
    await h.page.evaluate(() => {
      const store = (window as unknown as { __STORE__: { getState: () => { setVerseTab: (t: string) => void; clearHistory: () => void } } }).__STORE__.getState()
      store.clearHistory()
      store.setVerseTab('chat')
    })
    await h.page.locator('[title*="Romans 8:28 · direct quote"]').first().click()
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    await expect.poll(() => storeState<string>(h.page, 'verseTab')).toBe('bible')
    await expect.poll(() => storeState<string>(h.page, 'bibleRef')).toBe('Romans 8:28')
    await expect.poll(history).toContain('Romans 8:28')
    await invoke(h.page, 'program:clear')
  })

  test('a new detection leaves the Detected panel where it was scrolled', async () => {
    const refs = ['Genesis 1:1', 'Exodus 20:3', 'Psalm 23:1', 'Proverbs 3:5', 'Isaiah 40:31', 'Jeremiah 29:11', 'Matthew 5:9', 'Mark 16:15', 'Luke 1:37', 'John 14:6', 'Acts 1:8', 'Romans 12:2', 'Galatians 5:22', 'Ephesians 2:8', 'Hebrews 11:1']
    await goTo(h.page, 'bible')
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
    await h.page.waitForTimeout(1000)
    expect(await body.evaluate((el) => el.scrollTop), 'it jumped to the new detection').toBeGreaterThan(0)
  })

  test('a cited verse is marked green and a paraphrase orange', async () => {
    // The quotation first: words heard just after a verse is announced are that verse being read, not another to guess at.
    say(NEAR)
    await expect.poll(cards, { timeout: 10_000 }).toContain('John 3:16')
    say('Turn with me to Romans chapter 8 verse 28.')
    await expect.poll(cards, { timeout: 10_000 }).toContain('Romans 8:28')
    await goTo(h.page, 'bible')
    await expect(h.page.locator('[title*="Romans 8:28 · direct quote"] span[aria-hidden]').first()).toHaveCSS('background-color', 'rgb(34, 197, 94)')
    await expect(h.page.locator('[title*="John 3:16 · paraphrase"] span[aria-hidden]').first()).toHaveCSS('background-color', 'rgb(249, 115, 22)')
  })
})
