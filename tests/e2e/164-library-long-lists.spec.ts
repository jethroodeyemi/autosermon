/**
 * Long lists in the Library tab, 18 Oct: a folder of 400 songs and a running
 * order of 300 lines hold only the rows on screen, and everything a row does
 * still works on them. Opening one from search scrolls to it, Ctrl+A picks
 * every row whether it is drawn or not, Delete asks for all of them, the row
 * with the focus stays while the list scrolls away from it, and a row dragged
 * after a long scroll lands where it is dropped.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { invoke, launch, storeState, type Harness } from './helpers'
import type { Folder, Playlist, PlaylistSeparator, ServiceItem } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let page: Page

const P = 'e164'
const SONGS = 400
let ids: string[] = []
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

const list = () => page.locator('[data-library-region="bottom"] [role="listbox"]:visible')
const row = (id: string) => page.locator(`[data-lib-item="${id}"]:visible`)
const drawn = (): Promise<number> => page.locator('[data-library-region="bottom"] [data-lib-item]:visible').count()
const scrollList = (to: 'top' | 'bottom'): Promise<void> =>
  list().evaluate((el, where) => {
    el.scrollTop = where === 'top' ? 0 : el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  }, to)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  const folder: Folder = { id: `${P}-many`, name: `${P} Many songs`, parentId: null }
  await invoke(page, 'library:saveFolder', folder)
  const now = Date.now()
  const items: ServiceItem[] = Array.from({ length: SONGS }, (_, i) => ({
    id: makeId(),
    kind: 'song',
    name: `${P} song ${String(i).padStart(3, '0')}`,
    color: '#e0407a',
    slides: [textSlide(`line one of song ${i}`)],
    arrangement: null,
    folderId: folder.id,
    themeId: null,
    tags: [],
    createdAt: now,
    updatedAt: now
  }))
  // One evaluate for all of them: four hundred round trips through the test runner took longer than the test.
  await page.evaluate(async (all) => {
    const api = (window as unknown as { autosermon: Record<string, (x: unknown) => Promise<unknown>> }).autosermon
    for (const item of all) await api['library:saveItem']!(item)
  }, items)
  ids = items.map((i) => i.id)
  await invoke(page, 'library:savePlaylist', {
    id: `${P}-target`,
    name: `${P} Target`,
    itemIds: [],
    createdAt: now,
    updatedAt: now
  } satisfies Playlist)
  await store('refreshLibrary')
  await store('setScreen', 'service')
  await store('setLeftTab', 'library')
  await store('setLibraryView', { kind: 'folder', id: folder.id })
  await expect(row(ids[0]!)).toBeVisible()
})

test.afterAll(async () => {
  await h?.close()
})

test('a long folder holds only the rows on screen, at the height of all of them', async () => {
  const count = await drawn()
  expect(count).toBeGreaterThan(5)
  expect(count).toBeLessThan(150)
  // The scroll bar is as long as four hundred rows of 28 px with 2 px between.
  expect(await list().evaluate((el) => el.scrollHeight)).toBeGreaterThanOrEqual(SONGS * 30 - 2)

  await scrollList('bottom')
  await expect(row(ids[SONGS - 1]!)).toBeInViewport()
  await expect(page.locator(`[data-lib-item="${ids[0]}"]`)).toHaveCount(0)
  await scrollList('top')
  await expect(row(ids[0]!)).toBeInViewport()
})

test('opening one far down from search scrolls the folder to it', async () => {
  const far = ids[SONGS - 7]!
  await store('revealItem', far)
  await expect.poll(() => storeState<string>(page, 'activeItemId')).toBe(far)
  await expect(row(far)).toBeInViewport()
  await store('revealItem', ids[3]!)
  await expect(row(ids[3]!)).toBeInViewport()
})

test('the row with the focus stays while the list scrolls away, so Ctrl+A still picks every row', async () => {
  await row(ids[0]!).click()
  // The list brings the row it opened into view a frame after; scrolled before that, it goes back up once.
  await expect.poll(() => storeState<string>(page, 'activeItemId')).toBe(ids[0])
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await scrollList('bottom')
  await expect(row(ids[SONGS - 1]!)).toBeInViewport()
  await expect(page.locator(`[data-lib-item="${ids[0]}"]`)).toHaveCount(1)
  await expect(page.locator(`[data-lib-item="${ids[200]}"]`)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+a')
  await expect(row(ids[SONGS - 1]!)).toHaveAttribute('data-picked', 'true')

  // Delete asks once for every one of them, drawn or not; cancelled, nothing goes.
  await page.keyboard.press('Delete')
  const dialog = page.getByRole('dialog', { name: `Delete ${SONGS} presentations from the library?` })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  expect((await snapshot()).items.filter((i) => ids.includes(i.id))).toHaveLength(SONGS)
  await row(ids[SONGS - 1]!).press('Escape')
  await expect(page.locator('[data-library-region="bottom"] [data-picked]')).toHaveCount(0)
})

test('a row dragged after a long scroll lands on the playlist', async () => {
  await scrollList('bottom')
  const last = ids[SONGS - 1]!
  await row(last).click()
  await row(last).dragTo(page.locator(`[data-playlist-row="${P}-target"]:visible`))
  await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === `${P}-target`)?.itemIds).toEqual([last])
})

test('a long running order with headings scrolls to the line opened and reorders by drag', async () => {
  // Three hundred lines: a heading at the top and every thirty songs after it.
  const seps: PlaylistSeparator[] = Array.from({ length: 10 }, (_, i) => ({ id: `${P}-sep-${i}`, name: `${P} Part ${i + 1}` }))
  const itemIds: string[] = []
  for (let i = 0; i < 290; i++) {
    if (i % 29 === 0) itemIds.push(seps[i / 29]!.id)
    itemIds.push(ids[i]!)
  }
  const now = Date.now()
  await invoke(page, 'library:savePlaylist', {
    id: `${P}-long`,
    name: `${P} Long service`,
    itemIds,
    separators: seps,
    createdAt: now,
    updatedAt: now
  } satisfies Playlist)
  await store('refreshLibrary', ['playlists'])
  await store('setActivePlaylist', `${P}-long`)
  await expect(page.locator('[data-library-region="bottom"]')).toHaveAttribute('data-shows', 'playlist')
  await expect(page.locator(`[data-library-region="bottom"] [title="${P} Part 1"]:visible`)).toBeVisible()
  expect(await drawn()).toBeLessThan(150)

  const near = ids[285]!
  await store('revealItem', near)
  await expect(row(near)).toBeInViewport()

  // The last song, dragged onto the top half of the one five above it, goes in above that one.
  const moving = ids[289]!
  const onto = ids[284]!
  await scrollList('bottom')
  await expect(row(moving)).toBeInViewport()
  await row(moving).dragTo(row(onto), { targetPosition: { x: 20, y: 3 } })
  await expect
    .poll(async () => {
      const order = (await snapshot()).playlists.find((p) => p.id === `${P}-long`)?.itemIds ?? []
      return order.indexOf(moving) === order.indexOf(onto) - 1
    })
    .toBe(true)
})
