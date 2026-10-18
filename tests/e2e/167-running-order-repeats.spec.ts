/**
 * A running order that holds a song twice, and the deck's selection, 18 Oct.
 *
 * A Welcome loop between songs is in the order twice, as a ProPresenter
 * playlist brings it. Its rows were dragged and removed by id, so moving or
 * removing one copy took the other out too, both copies showed as open, and
 * Next on the second copy went back to the song after the first. Clicking the
 * open song's row again put the deck back on its first slide. A Shift-click
 * in a filtered deck picked the slides the filter hides, and Delete took them.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { invoke, launch, type Harness } from './helpers'
import type { Playlist, ServiceItem } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let page: Page

const P = 'e167'
const PL = `${P}-order`
type Win = { __STORE__: { getState: () => Record<string, unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(
    ([name, rest]) => ((window as unknown as Win).__STORE__.getState()[name as string] as (...a: unknown[]) => unknown)(...(rest as unknown[])),
    [fn, args] as const
  )
const state = <T>(key: string): Promise<T> =>
  page.evaluate((k) => (window as unknown as Win).__STORE__.getState()[k] as T, key)
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
const order = async (): Promise<string[]> => (await snapshot()).playlists.find((p) => p.id === PL)?.itemIds ?? []
const row = (id: string) => page.locator(`[data-library-region="bottom"] [data-lib-item="${id}"]:visible`)
const card = (i: number) => page.locator(`[data-slide-index="${i}"]:visible`).first()

const song = (name: string, lines: string[]): ServiceItem => ({
  id: makeId(),
  kind: 'song',
  name,
  color: '#e0407a',
  slides: lines.map((line) => textSlide(line)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

let loop: ServiceItem
let first: ServiceItem
let second: ServiceItem

const setOrder = async (itemIds: string[]): Promise<void> => {
  const pl: Playlist = { id: PL, name: `${P} Order`, itemIds, createdAt: Date.now(), updatedAt: Date.now() }
  await invoke(page, 'library:savePlaylist', pl)
  await store('refreshLibrary', ['playlists'])
  await expect.poll(async () => (await state<Playlist[]>('playlists')).find((p) => p.id === PL)?.itemIds).toEqual(itemIds)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  loop = song(`${P} Welcome loop`, ['welcome words'])
  first = song(`${P} Song one`, ['line one of song one', 'line two of song one'])
  second = song(`${P} Song two`, ['line one of song two'])
  for (const item of [loop, first, second]) await invoke(page, 'library:saveItem', item)
  await store('refreshLibrary')
  await setOrder([loop.id, first.id, loop.id, second.id])
  await store('setScreen', 'service')
  await store('setActivePlaylist', PL)
  await store('setLibraryView', { kind: 'playlist' })
  await expect(row(loop.id)).toHaveCount(2)
})

test.afterAll(async () => {
  await h?.close()
})

test('the copy clicked is the one open, and Next steps on from it', async () => {
  await row(loop.id).nth(1).click()
  await expect.poll(() => state<number | null>('activeEntry')).toBe(2)
  await expect(row(loop.id).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(row(loop.id).nth(0)).toHaveAttribute('aria-selected', 'false')

  // The loop's one slide up, then Next: the song after this copy, not after the first.
  await store('goLiveSlide', loop.id, 0)
  await store('nextSlide')
  await expect.poll(async () => (await invoke<{ content: { itemId?: string } | null }>(page, 'program:state')).content?.itemId).toBe(second.id)
})

test('dragging one copy moves only that copy', async () => {
  await setOrder([loop.id, first.id, loop.id, second.id])
  // The second loop, dropped on the top half of the first song.
  await row(loop.id).nth(1).dragTo(row(first.id), { targetPosition: { x: 20, y: 3 } })
  await expect.poll(order).toEqual([loop.id, loop.id, first.id, second.id])
})

test('Remove from playlist takes out only the copy right-clicked', async () => {
  await setOrder([loop.id, first.id, loop.id, second.id])
  await row(loop.id).nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from playlist' }).click()
  await expect.poll(order).toEqual([loop.id, first.id, second.id])
})

test('clicking the open row again keeps the slide the deck is on', async () => {
  await setOrder([loop.id, first.id, loop.id, second.id])
  await row(first.id).click()
  await expect.poll(() => state<string | null>('activeItemId')).toBe(first.id)
  await store('selectSlide', 1)
  await row(first.id).click()
  // Give a reset the time to happen, then check it did not.
  await page.waitForTimeout(200)
  expect(await state<number>('selectedSlideIndex')).toBe(1)
})

test('Shift-click in a filtered deck picks only the slides shown', async () => {
  const deck = song(`${P} Filtered`, ['alpha one', 'beta one', 'alpha two', 'beta two', 'alpha three'])
  await invoke(page, 'library:saveItem', deck)
  await store('refreshLibrary', ['items'], [deck.id])
  await store('setActiveItem', deck.id)
  await store('setSlideFilter', 'alpha')
  await expect(card(4)).toBeVisible()
  await expect(card(1)).toHaveCount(0)

  // The item opened on its first slide, which is where the range starts.
  await card(4).click({ modifiers: ['Shift'] })
  await card(4).press('Delete')
  const dialog = page.getByRole('dialog', { name: 'Delete slides' })
  // Slides 0, 2 and 4: the two the filter hides are not among them.
  await expect(dialog).toContainText('Delete 3 slides')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await store('setSlideFilter', '')
})
