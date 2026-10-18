/**
 * → and ← along a running order with headings in it, as ProPresenter does.
 *
 * - A heading is passed over both ways: → at the end of the song before one
 *   did nothing, and a heading at the top of a playlist opened an empty deck.
 * - An item the open playlist does not hold stays within itself: → on its
 *   last slide put the first song of the running order on the screens.
 * - An item just opened, with nothing up, starts from its first slide: the
 *   first → put up its second.
 * - Deleting the open item opens the next one in the playlist, not the first
 *   song of the whole library.
 * - Switching translation keeps the chapter browser on the verse it was on.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { BibleTranslation, Playlist, ProgramState, ServiceItem } from '../../src/shared/types'

let h: Harness
let page: Page

const P = 'e160'
const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

/** What is on the slide layer, as `name:index`. */
const up = async (): Promise<string | null> => {
  const content = (await program()).content
  if (content?.type !== 'slide') return null
  const name = [a, b, loose].find((i) => i.id === content.itemId)?.name ?? content.itemId
  return `${name}:${content.slideIndex}`
}

const song = (name: string, lines: number): ServiceItem => ({
  id: makeId(),
  kind: 'song',
  name,
  color: '#e0407a',
  slides: Array.from({ length: lines }, (_, i) => textSlide(`${name} line ${i + 1}`)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const a = song(`${P} A`, 3)
const b = song(`${P} B`, 2)
const loose = song(`${P} Loose`, 2)
const order: Playlist = {
  id: `${P}-list`,
  name: `${P} Sunday`,
  itemIds: [`${P}-praise`, a.id, `${P}-word`, b.id],
  separators: [
    { id: `${P}-praise`, name: 'Praise' },
    { id: `${P}-word`, name: 'Word' }
  ],
  createdAt: Date.now(),
  updatedAt: Date.now()
} as Playlist

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  for (const item of [a, b, loose]) await invoke(page, 'library:saveItem', item)
  await invoke(page, 'library:savePlaylist', order)
  await store('refreshLibrary')
  await goTo(page, 'service')
  await page.locator('header').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
})

test.afterAll(async () => {
  await h?.close()
})

test('a playlist with a heading at the top opens its first song', async () => {
  await store('setActivePlaylist', order.id)
  expect(await storeState<string>(page, 'activeItemId')).toBe(a.id)
})

test('→ on a song just opened, with nothing up, puts up its first slide; ← does nothing', async () => {
  await invoke(page, 'program:clear')
  await store('setActivePlaylist', order.id)
  await page.keyboard.press('ArrowLeft')
  await page.waitForTimeout(200)
  expect(await up()).toBeNull()
  await page.keyboard.press('ArrowRight')
  await expect.poll(up).toBe(`${P} A:0`)
})

test('→ and ← step over a heading', async () => {
  await store('goLiveSlide', a.id, 2)
  await expect.poll(up).toBe(`${P} A:2`)
  await page.keyboard.press('ArrowRight')
  await expect.poll(up).toBe(`${P} B:0`)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(up).toBe(`${P} A:2`)
})

test('an item the playlist does not hold stays on its last slide', async () => {
  await store('setActiveItem', loose.id)
  await store('goLiveSlide', loose.id, 1)
  await expect.poll(up).toBe(`${P} Loose:1`)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(300)
  expect(await up()).toBe(`${P} Loose:1`)
  await invoke(page, 'program:clear')
})

test('deleting the open song opens the next one in the playlist', async () => {
  await store('setActivePlaylist', order.id)
  expect(await storeState<string>(page, 'activeItemId')).toBe(a.id)
  await store('deleteItem', a.id)
  await expect.poll(() => storeState<string>(page, 'activeItemId')).toBe(b.id)
})

test('switching translation keeps the chapter browser on the verse it was on', async () => {
  await goTo(page, 'bible')
  await store('setVerseTab', 'bible')
  await store('loadChapter', 'John 3')
  await store('setCurrentVerse', 15)
  const was = await storeState<string>(page, 'translation')
  const installed = await invoke<BibleTranslation[]>(page, 'bible:translations')
  const other = installed.find((t) => t.installed && t.id !== was)?.id
  test.skip(!other, 'only one translation installed')
  await store('setTranslation', other)
  const verseAt = async (): Promise<string> => {
    const at = await storeState<number>(page, 'currentVerseIndex')
    const verses = await storeState<Array<{ verse: number; translation: string }>>(page, 'chapterVerses')
    return `${verses[at]?.translation} ${verses[at]?.verse}`
  }
  await expect.poll(verseAt).toBe(`${other} 16`)
  await store('setTranslation', was)
  await expect.poll(verseAt).toBe(`${was} 16`)
})
