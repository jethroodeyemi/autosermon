/**
 * The version the preacher names becomes the one in use.
 *
 * "Turn with me to John 3:16 in the World English Bible": with that version
 * installed, the verse comes out in its words, the Bible pane shows it, and
 * with Auto live on the verse already on screen follows it, keeping when it
 * comes down. With Auto live off the screen stays the operator's. Words that
 * merely contain a name — "on the web" — change nothing.
 *
 * Driven through the real transcription path (transcribe:pushText, the same
 * settled line a driver hands over), with a fixture WEB carrying its own
 * wording so the switch shows in the text.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, startFakeAsr, storeState, type FakeAsr, type Harness } from './helpers'
import type { BibleTranslation, Detection, ProgramState, Settings, Verse } from '../../src/shared/types'

const WEB_316 =
  'For God so loved the world, that he gave his one and only Son, that whoever believes in him should not perish, but have eternal life.'
const WEB_317 = 'For God didn’t send his Son into the world to judge the world, but that the world should be saved through him.'
const WEB_231 = 'Yahweh is my shepherd; I shall lack nothing.'

test.describe.configure({ mode: 'serial' })

let h: Harness
let asr: FakeAsr

const webFile = (): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'as-e2e99-')), 'WEB.json')
  writeFileSync(
    file,
    JSON.stringify({
      translation: { id: 'WEB', name: 'World English Bible', language: 'en', copyright: 'Public domain.' },
      verses: [
        { b: 43, c: 3, v: 16, t: WEB_316 },
        { b: 43, c: 3, v: 17, t: WEB_317 },
        { b: 19, c: 23, v: 1, t: WEB_231 }
      ]
    })
  )
  return file
}

const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const inUse = async (): Promise<string> => (await settings()).bible.defaultTranslation
/** A settled line, exactly as a driver hands one over. */
const speak = (text: string): Promise<void> => invoke(h.page, 'transcribe:pushText', text, true)
const setAutoLive = (on: boolean): Promise<void> =>
  h.page.evaluate((v) => (window as unknown as { __STORE__: { getState: () => { setAutoLive: (b: boolean) => void } } }).__STORE__.getState().setAutoLive(v), on)

/** Back to the KJV, as the operator would pick it. */
const useKjv = async (): Promise<void> => {
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'KJV' } })
  await expect.poll(() => storeState<string>(h.page, 'translation')).toBe('KJV')
}

const kjvJohn316 = async (): Promise<Verse[]> =>
  invoke<Verse[]>(h.page, 'bible:verses', 'KJV', { book: 'John', bookIndex: 43, chapter: 3, verse: 16, endVerse: 17 })

test.beforeAll(async () => {
  h = await launch()
  asr = await startFakeAsr()
  await invoke(h.page, 'settings:patch', { transcription: { mode: 'remote', remoteUrl: asr.url } })
  const imported = await invoke<BibleTranslation[]>(h.page, 'bible:importFile', [webFile()])
  expect(imported.map((t) => t.id)).toEqual(['WEB'])
  await invoke(h.page, 'transcribe:start', 'remote')
})

test.afterAll(async () => {
  await invoke(h?.page, 'transcribe:stop').catch(() => undefined)
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await asr?.close()
  await h?.close()
})


test('named with the reference: the verse comes out in that version, and the Bible pane shows it', async () => {
  await useKjv()
  await setAutoLive(false)
  await speak('Turn with me to John 3:16 in the World English Bible.')

  await expect.poll(inUse, { message: 'naming the version did not make it the one in use' }).toBe('WEB')
  await expect
    .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).find((d) => d.ref.startsWith('John 3:16'))?.verses[0]?.text, {
      message: 'the reference in the same breath was not read in the named version'
    })
    .toBe(WEB_316)

  await goTo(h.page, 'bible')
  await expect(h.page.getByRole('button', { name: /^WEB\b/ }).first()).toBeVisible()
})

test('with Auto live on, the verse on screen follows the version named, in place', async () => {
  await useKjv()
  await setAutoLive(true)
  await invoke(h.page, 'program:show', { type: 'scripture', verses: await kjvJohn316(), ref: 'John 3:16-17', translation: 'KJV' })
  const before = await program()
  expect(before.content?.type === 'scripture' && before.content.translation).toBe('KJV')

  await speak('Now listen to how the World English Bible puts it.')

  await expect
    .poll(async () => {
      const c = (await program()).content
      return c?.type === 'scripture' ? c.translation : null
    }, { message: 'the verse on screen did not follow the version named' })
    .toBe('WEB')
  const after = (await program()).content
  if (after?.type !== 'scripture') throw new Error('the verse came down')
  // The passage is up a verse at a time: the verse up changes version, and the reading stays.
  expect(after.ref).toBe('John 3:16')
  expect(after.verses.map((v) => v.text)).toEqual([WEB_316])
  expect(after.reading).toMatchObject({ chapter: 3, verse: 16, endVerse: 17 })
  // The same verse, changed in place: it keeps the clock it went up with.
  expect((await program()).contentAt).toBe(before.contentAt)
  await setAutoLive(false)
})

test('with Auto live off, the version switches and the screen stays as the operator left it', async () => {
  await useKjv()
  await setAutoLive(false)
  await invoke(h.page, 'program:show', { type: 'scripture', verses: await kjvJohn316(), ref: 'John 3:16-17', translation: 'KJV' })

  await speak('In the World English Bible it reads a little differently.')

  await expect.poll(inUse).toBe('WEB')
  await h.page.waitForTimeout(600)
  const c = (await program()).content
  expect(c?.type === 'scripture' && c.translation).toBe('KJV')
})

test('a card found before the switch goes up in the version now in use, labelled with it', async () => {
  await useKjv()
  await setAutoLive(false)
  await invoke(h.page, 'program:clear')
  await speak('Psalm 23 verse 1.')
  await expect
    .poll(async () => (await storeState<Detection[]>(h.page, 'detections')).find((d) => d.ref.startsWith('Psalms 23:1'))?.verses[0]?.translation)
    .toBe('KJV')

  // The operator picks the WEB now; the card still holds the KJV's words.
  await invoke(h.page, 'settings:patch', { bible: { defaultTranslation: 'WEB' } })
  await expect.poll(() => storeState<string>(h.page, 'translation')).toBe('WEB')
  await goTo(h.page, 'bible')
  const card = await storeState<Detection[]>(h.page, 'detections').then((list) => list.find((d) => d.ref.startsWith('Psalms 23:1'))!)
  await h.page.locator(`[data-row-id="${card.id}"]`).click()

  await expect
    .poll(async () => {
      const c = (await program()).content
      return c?.type === 'scripture' ? `${c.translation}|${c.verses[0]?.text}` : null
    }, { message: 'the card went up in its old words, or under the wrong name' })
    .toBe(`WEB|${WEB_231}`)
})

test('words that only contain a name, or the setting switched off, change nothing', async () => {
  await useKjv()
  await speak('You can find this week’s sermon notes on the web.')
  await h.page.waitForTimeout(600)
  expect(await inUse()).toBe('KJV')

  await invoke(h.page, 'settings:patch', { bible: { general: { followNamedVersion: false } } })
  try {
    await speak('Let us read it from the World English Bible.')
    await h.page.waitForTimeout(600)
    expect(await inUse(), 'the setting was off').toBe('KJV')
  } finally {
    await invoke(h.page, 'settings:patch', { bible: { general: { followNamedVersion: true } } })
  }
})

test('the setting is in Settings → Bible, on the Detection tab', async () => {
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, tab?: string) => void } } }).__STORE__
      .getState()
      .setSettingsPage('bible', 'Detection')
  )
  const row = h.page.getByText('Switch to a version the preacher names', { exact: true })
  await expect(row).toBeVisible()
})
