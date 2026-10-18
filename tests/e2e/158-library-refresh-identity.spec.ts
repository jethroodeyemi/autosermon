/**
 * The library's changes taken in without drawing the whole window again, 17 Oct.
 *
 * Every save of the open item drew every slide card of its deck again a
 * moment later, when main's copy came back, and every delete read the whole
 * library again — every song sent across a second time. Now what did not
 * change stays the object the window already held, so React's memo holds,
 * and a delete waits for main's own announcement of what it changed.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { invoke, launch, type Harness } from './helpers'
import type { Playlist, PlaylistFolder, ServiceItem } from '../../src/shared/types'

let h: Harness
let page: Page

const P = 'e158'
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

type Held = { items: ServiceItem[]; playlists: Playlist[]; deleted: Array<{ id: string }>; playlistFolders: PlaylistFolder[] }
type HeldWin = { __STORE__: { getState: () => Held }; __held?: Held }

/** Keeps the store's lists as they are now, to compare with later by identity. */
const hold = (): Promise<void> =>
  page.evaluate(() => {
    const w = window as unknown as HeldWin
    w.__held = { ...w.__STORE__.getState() }
  })

const song = (name: string): ServiceItem => ({
  id: makeId(),
  kind: 'song',
  name: `${P} ${name}`,
  color: '#e0407a',
  slides: ['First line', 'Second line', 'Third line'].map((t) => textSlide(`${name} ${t}`)),
  arrangement: null,
  folderId: null,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const songs = { a: song('A'), b: song('B'), c: song('C'), d: song('D'), e: song('E') }
const deletedIds = (): Promise<string[]> =>
  page.evaluate(() => (window as unknown as HeldWin).__STORE__.getState().deleted.map((d) => d.id))

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  for (const item of Object.values(songs)) await invoke(page, 'library:saveItem', item)
  const now = Date.now()
  await invoke(page, 'library:savePlaylist', { id: `${P}-p`, name: `${P} Sunday`, itemIds: [songs.a.id, songs.b.id], createdAt: now, updatedAt: now } satisfies Playlist)
  await invoke(page, 'library:savePlaylist', { id: `${P}-q`, name: `${P} Evening`, itemIds: [songs.c.id], createdAt: now, updatedAt: now } satisfies Playlist)
  await invoke(page, 'library:savePlaylistFolder', { id: `${P}-f`, name: `${P} Old services`, parentId: null } satisfies PlaylistFolder)
  await invoke(page, 'library:savePlaylist', {
    id: `${P}-r`,
    name: `${P} Last year`,
    itemIds: [songs.a.id],
    folderId: `${P}-f`,
    createdAt: now,
    updatedAt: now
  } as Playlist)
  await store('refreshLibrary')
})

test.afterAll(async () => {
  await h?.close()
})

test('an edit to one slide keeps every other slide and item as they were', async () => {
  await hold()
  await page.evaluate(
    ([id]) =>
      (window as unknown as { __STORE__: { getState: () => { updateItem: (id: string, fn: (i: ServiceItem) => ServiceItem) => Promise<unknown> } } }).__STORE__
        .getState()
        .updateItem(id!, (item) => ({ ...item, slides: item.slides.map((s, i) => (i === 1 ? { ...s, title: 'Edited' } : s)) })),
    [songs.a.id]
  )
  // Main's copy comes back with the change it announces, a moment after the save.
  await page.waitForTimeout(800)
  const kept = await page.evaluate(
    ([a, b]) => {
      const w = window as unknown as HeldWin
      const now = w.__STORE__.getState()
      const was = w.__held!
      const find = (list: ServiceItem[], id: string): ServiceItem => list.find((i) => i.id === id)!
      return {
        title: find(now.items, a!).slides[1]!.title,
        firstSlide: find(now.items, a!).slides[0] === find(was.items, a!).slides[0],
        otherItem: find(now.items, b!) === find(was.items, b!),
        playlists: now.playlists === was.playlists
      }
    },
    [songs.a.id, songs.b.id]
  )
  expect(kept).toEqual({ title: 'Edited', firstSlide: true, otherItem: true, playlists: true })
})

test('a delete shows at once, keeps what it did not touch, and Recovery follows', async () => {
  await hold()
  await store('deleteItem', songs.c.id)
  await expect.poll(deletedIds).toContain(songs.c.id)
  const kept = await page.evaluate(
    ([a, c]) => {
      const w = window as unknown as HeldWin
      const now = w.__STORE__.getState()
      const was = w.__held!
      return {
        gone: !now.items.some((i) => i.id === c),
        item: now.items.find((i) => i.id === a) === was.items.find((i) => i.id === a),
        sunday: now.playlists.find((p) => p.id === 'e158-p') === was.playlists.find((p) => p.id === 'e158-p'),
        evening: now.playlists.find((p) => p.id === 'e158-q')?.itemIds
      }
    },
    [songs.a.id, songs.c.id]
  )
  expect(kept).toEqual({ gone: true, item: true, sunday: true, evening: [] })
})

test('several deleted together all go to Recovery', async () => {
  await store('deleteItems', [songs.d.id, songs.e.id])
  await expect.poll(deletedIds).toEqual(expect.arrayContaining([songs.d.id, songs.e.id]))
  const items = await page.evaluate(() => (window as unknown as HeldWin).__STORE__.getState().items.map((i) => i.id))
  expect(items).not.toContain(songs.d.id)
  expect(items).not.toContain(songs.e.id)
  const trash = await invoke<{ deleted: Array<{ id: string }> }>(page, 'library:snapshot')
  expect(trash.deleted.map((d) => d.id)).toEqual(expect.arrayContaining([songs.d.id, songs.e.id]))
})

test('a playlist folder deleted takes its playlists with it, and Recovery has them', async () => {
  await store('deletePlaylistFolder', `${P}-f`)
  // Awaited: the window holds main's state as soon as the delete returns.
  const now = await page.evaluate(() => {
    const st = (window as unknown as HeldWin).__STORE__.getState()
    return {
      folder: st.playlistFolders.some((f) => f.id === 'e158-f'),
      playlist: st.playlists.some((p) => p.id === 'e158-r'),
      recovery: st.deleted.some((d) => d.id === 'e158-r')
    }
  })
  expect(now).toEqual({ folder: false, playlist: false, recovery: true })
})
