/**
 * A service in every language the app has, one after another in one app.
 *
 * The language is chosen in Settings → General and the sermon's language is
 * answered where the app asks for it; then a church does what it does: types a
 * reference, looks a phrase up, preaches one, quotes a verse, tells the screens
 * to move, asks the desk for a passage, and sings. The words come from a
 * stand-in transcription server, through the real pipeline.
 *
 * Going through them in turn is part of it: whatever one language leaves
 * behind is in the way of the next.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import { EVERY_LANGUAGE, type LanguageFixture } from './fixtures/every-language'
import { makeId, textSlide } from '../../src/shared/defaults'
import { spokenExamples } from '../../src/shared/spoken-examples'
import { SCHEDULE_VERSION, segmentKind } from '../../src/shared/types'
import type { DirectorState, HeardRequest, Playlist, ProgramState, SearchResult, ServiceItem, Settings } from '../../src/shared/types'

let h: Harness
let asr: FakeAsr

/** The app's own words in a language, by the English ones. */
const wordsOf = (code: string): ((text: string) => string) => {
  if (code === 'en') return (text) => text
  const words = JSON.parse(readFileSync(join(__dirname, `../../resources/locales/${code}.json`), 'utf8')) as Record<string, string>
  return (text) => {
    expect(words[text], `“${text}” is in ${code}.json`).toBeTruthy()
    return words[text]!
  }
}

const bibleFile = (id: string, verses: LanguageFixture['verses']): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'spec192-')), `${id}.json`)
  // No language in the file: its words say what it is.
  writeFileSync(file, JSON.stringify({ translation: { id, name: id }, verses }))
  return file
}
const bibleId = (code: string): string => `X${code.toUpperCase()}`

const settingsOf = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
/** What is up: the first verse of what is read, or a slide of an item. */
const up = async (): Promise<string> => {
  const c = (await program()).content
  if (c?.type === 'scripture') return c.verses[0]?.ref ?? c.ref
  if (c?.type === 'slide') return `slide ${c.slideIndex}`
  return c?.type ?? 'nothing'
}
const store = (page: Page, call: string, ...args: unknown[]): Promise<void> =>
  page.evaluate(
    async ([name, given]) => {
      await (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }).__STORE__.getState()[name as string]!(...(given as unknown[]))
    },
    [call, args] as const
  )
const chooseLanguage = async (code: string): Promise<void> => {
  await store(h.page, 'setSettingsPage', 'version')
  await h.page.locator('select').filter({ has: h.page.locator('option[value="system"]') }).selectOption(code)
}
/** A line as it is said: a few words at a time, then settled, with the stop a recogniser ends it on. */
const say = async (line: string): Promise<void> => {
  const text = /[.!?。]$/.test(line) ? line : `${line}${/[\p{Script=Han}\p{Script=Hiragana}]/u.test(line) ? '。' : '.'}`
  const parts = /[\p{Script=Han}\p{Script=Hiragana}]/u.test(text) ? text.split(/(?<=[、。\s]|.{6})/u) : text.split(/(?<=\s)/u)
  for (let i = 3; i < parts.length; i += 3) {
    asr.say(parts.slice(0, i).join(''), false)
    await h.page.waitForTimeout(90)
  }
  asr.say(text, true)
}

test.beforeAll(async () => {
  test.setTimeout(120_000)
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-'))
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ transcription: { language: 'en' } }))
  h = await launch({ userData })
  asr = await startFakeAsr()
  for (const l of EVERY_LANGUAGE) await invoke(h.page, 'bible:importFile', [bibleFile(bibleId(l.code), l.verses)])
  await invoke(h.page, 'settings:patch', {
    transcription: { mode: 'remote', remoteUrl: asr.url, keepHistory: false },
    voice: { requests: { mode: 'act' } },
    hotkeys: { voiceSlideControl: { key: '', enabled: true } }
  })
  await invoke(h.page, 'program:setupScreens').catch(() => undefined)
  await invoke(h.page, 'transcribe:start', 'remote')
  await asr.connected()
})

test.afterAll(async () => {
  await invoke(h?.page, 'director:stop').catch(() => undefined)
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await asr?.close()
  await h?.close()
})

for (const l of EVERY_LANGUAGE) {
  test(`${l.name}: chosen, typed, searched, preached and sung`, async () => {
    test.setTimeout(90_000)
    const { page } = h
    const words = wordsOf(l.code)
    const said = spokenExamples(l.code)
    await invoke(page, 'program:clear')
    // What the last language sang is over: in a part that sings, no verse goes up by itself.
    await store(page, 'saveSchedule', { id: 'spec192-none', name: '192', createdAt: Date.now(), updatedAt: Date.now(), version: SCHEDULE_VERSION, sessions: [] })
    await invoke(page, 'director:use', 'spec192-none', null)

    await test.step('the app and the sermon are in it, and so is the Bible', async () => {
      await chooseLanguage(l.code)
      await expect(page.locator('header').getByRole('button', { name: words('Presentation'), exact: true })).toBeVisible()
      const asked = page.getByRole('dialog', { name: words('Sermon language') })
      await expect(asked.getByRole('combobox')).toHaveValue(l.code)
      await asked.getByRole('button', { name: words('Done') }).click()
      await expect(asked).toHaveCount(0)
      await expect.poll(async () => (await settingsOf()).bible.defaultTranslation, { timeout: 15_000 }).toBe(bibleId(l.code))
      expect((await settingsOf()).transcription).toMatchObject({ language: l.code, askLanguage: false })
      await expect.poll(() => storeState<string>(page, 'translation')).toBe(bibleId(l.code))
    })

    await test.step('a reference typed in full, and in short', async () => {
      await page.locator('header').getByRole('button', { name: words('Bible'), exact: true }).click()
      await store(page, 'setVerseTab', 'bible')
      const box = page.getByLabel(words('Bible reference')).first()
      for (const [typed, verse] of [[said.reference, 16], [l.typed, 17]] as const) {
        await box.fill(typed)
        await box.press('Enter')
        await expect(page.locator('article:visible').filter({ hasText: l.verses.find((v) => v.b === 43 && v.v === verse)!.t }), typed).toContainText(`${l.john} 3:${verse}`)
      }
    })

    await test.step('a phrase looked up', async () => {
      const verse = l.verses.find((v) => v.b === 45 && v.v === 28)!.t
      const phrase = verse.slice(0, Math.ceil(verse.length / 2))
      const found = await invoke<SearchResult[]>(page, 'bible:search', { text: phrase, mode: 'offline', translation: bibleId(l.code), threshold: 50, limit: 5 })
      expect(found[0]?.verse.ref, phrase).toBe('Romans 8:28')
    })

    await store(page, 'newTranscriptSession')
    await store(page, 'setAutoLive', true)

    await test.step('a reference said goes up, under the book’s own name', async () => {
      await say(said.referenceInWords)
      await expect.poll(up, { timeout: 8000, message: said.referenceInWords }).toBe('Romans 8:28')
      expect((await program()).content).toMatchObject({ verses: [{ localBook: l.romans }] })
      await expect(page.locator('body')).toContainText(`${l.romans} 8:28`)
      expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/\b(?:Romans|John|Psalms?) \d/)
    })

    await test.step('the verses move as they are told to', async () => {
      await say(said.nextVerse)
      await expect.poll(up, { timeout: 6000, message: said.nextVerse }).toBe('Romans 8:29')
      await say(said.previousVerse)
      await expect.poll(up, { timeout: 6000, message: said.previousVerse }).toBe('Romans 8:28')
      await say(said.clearScreen)
      await expect.poll(up, { timeout: 6000, message: said.clearScreen }).toBe('nothing')
    })

    await test.step('a verse quoted is found', async () => {
      // On its own: beside a reference it is the reference that is taken.
      await store(page, 'newTranscriptSession')
      await say(l.verses.find((v) => v.b === 43 && v.v === 16)!.t)
      await expect.poll(async () => (await storeState<Array<{ ref: string }>>(page, 'detections')).map((d) => d.ref), { timeout: 8000 }).toContain('John 3:16')
    })

    await test.step('a passage asked of the desk goes up', async () => {
      await say(said.asksPassage)
      await expect.poll(up, { timeout: 8000, message: said.asksPassage }).toBe('Romans 8:1')
      // On the strip as it was said, and with the book's own name.
      const [request] = await storeState<HeardRequest[]>(page, 'requests')
      expect(request).toMatchObject({ decision: 'acted', action: expect.stringContaining(`${l.romans} 8`) as string })
      const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
      expect(plain(said.asksPassage)).toContain(plain(request!.heard))
    })

    await test.step('slides move when asked, and a song is followed', async () => {
      const song: ServiceItem = {
        id: makeId(), kind: 'song', name: `192 ${l.name}`, color: '#e0407a', slides: l.song.map((s) => textSlide(s)),
        arrangement: null, folderId: null, themeId: null, tags: [], createdAt: Date.now(), updatedAt: Date.now()
      }
      const list: Playlist = { id: makeId(), name: `192 ${l.name}`, itemIds: [song.id], createdAt: Date.now(), updatedAt: Date.now() }
      await invoke(page, 'library:saveItem', song)
      await invoke(page, 'library:savePlaylist', list)

      await store(page, 'newTranscriptSession')
      await invoke(page, 'program:show', { type: 'slide', itemId: song.id, slideIndex: 0, slide: song.slides[0] })
      await say(said.nextSlide)
      await expect.poll(up, { timeout: 6000, message: said.nextSlide }).toBe('slide 1')
      await say(said.previousSlide)
      await expect.poll(up, { timeout: 6000, message: said.previousSlide }).toBe('slide 0')
      await say(said.asksSlide)
      await expect.poll(up, { timeout: 6000, message: said.asksSlide }).toBe('slide 1')
      await invoke(page, 'program:clear')

      // A service whose singing is named as the app names it in this language.
      const name = words('Praise & Worship')
      expect(segmentKind(name), name).toBe('praise')
      const id = `spec192-${l.code}`
      await store(page, 'saveSchedule', {
        id, name: `192 ${l.name}`, createdAt: Date.now(), updatedAt: Date.now(), version: SCHEDULE_VERSION,
        sessions: [{ id: `${id}-sung`, name, start: '09:00', duration: 1200, kind: segmentKind(name), triggerItemId: null, triggerSlideIndex: null, triggered: false, playlistId: list.id }]
      })
      expect((await invoke<DirectorState>(page, 'director:use', id, list.id)).songCount).toBe(1)
      await invoke(page, 'director:start')
      await invoke(page, 'director:goToSegment', 0)
      await page.waitForTimeout(300)
      for (const [n, slide] of l.song.entries()) {
        await say(slide.replace('\n', ' '))
        await expect.poll(up, { timeout: 8000, message: `slide ${n + 1} sung` }).toBe(`slide ${n}`)
        await page.waitForTimeout(400)
      }
      await invoke(page, 'director:stop')
    })
  })
}
