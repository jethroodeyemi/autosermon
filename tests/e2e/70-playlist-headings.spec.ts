/**
 * Naming the parts of a running order.
 *
 * A playlist that belongs to an imported order of service already shows that
 * order's session names, which is useful to a church that imports one and no
 * use at all to a church that builds its Sunday by hand. So an operator can
 * put a heading in and call it whatever they call that part of their morning.
 *
 * Driven through the interface rather than the store, because what is being
 * claimed is that somebody can do this: the button offers it, the dialog takes
 * a name, the heading appears in the order, and it is still there next week.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Playlist, ServiceItem } from '../../src/shared/types'

let h: Harness
let playlistId = ''

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()

  const songs: ServiceItem[] = ['Shine Jesus Shine', 'Glory glory Lord', 'We hail you'].map((name, i) => ({
    id: `p70-song-${i}`,
    kind: 'song',
    name,
    color: '#e0407a',
    slides: [],
    arrangement: null,
    folderId: null,
    themeId: null,
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }))
  for (const song of songs) await invoke(h.page, 'library:saveItem', song)

  const saved = await invoke<Playlist>(h.page, 'library:savePlaylist', {
    id: 'p70',
    name: 'A morning built by hand',
    itemIds: songs.map((s) => s.id),
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
  playlistId = saved.id

  await goTo(h.page, 'service')
  await h.page.evaluate((id) => {
    ;(window as unknown as { __STORE__: { getState: () => { setActivePlaylist: (v: string) => void } } })
      .__STORE__.getState()
      .setActivePlaylist(id)
  }, playlistId)
  // The list is there once the window has read the new playlist, which a busy machine takes its time over.
  await expect(h.page.locator('[data-library-region="bottom"]')).toHaveAttribute('data-shows', 'playlist')
})

test.afterAll(async () => {
  await h?.close()
})

const readPlaylist = async (): Promise<Playlist> => {
  const snap = await invoke<{ playlists: Playlist[] }>(h.page, 'library:snapshot')
  return snap.playlists.find((p) => p.id === playlistId)!
}

test('the add button offers a heading inside a playlist', async () => {
  await h.page.locator('[data-library-region="bottom"]').getByRole('button', { name: 'Add content', exact: true }).click()
  await expect(h.page.getByText('Section heading…')).toBeVisible()
})

test('and takes whatever the church calls that part of the morning', async () => {
  await h.page.getByText('Section heading…').click()
  await h.page.getByRole('textbox').last().fill('Praise & Worship')
  await h.page.getByRole('button', { name: 'Create' }).click()
  await h.page.waitForTimeout(500)

  const list = await readPlaylist()
  expect(list.separators, 'the heading was not saved').toHaveLength(1)
  expect(list.separators?.[0].name).toBe('Praise & Worship')
  // In the running order, so it can be dragged like anything else in it.
  expect(list.itemIds).toContain(list.separators![0].id)
  await expect(h.page.getByTitle(/^Praise & Worship$/)).toBeVisible()

  // A heading is not a presentation, and the count beside the playlist must
  // not say otherwise — three songs stay three songs.
  const row = h.page.getByTitle('A morning built by hand', { exact: true })
    await expect(row.locator('[class*="rowCount"]')).toHaveText('3')
})

test('it moves in the order like the songs around it', async () => {
  const before = await readPlaylist()
  const sepId = before.separators![0].id
  expect(before.itemIds[before.itemIds.length - 1], 'it should have been appended').toBe(sepId)

  // The same rewrite a drag performs: one list, one order.
  await invoke(h.page, 'library:savePlaylist', {
    ...before,
    itemIds: [sepId, ...before.itemIds.filter((id) => id !== sepId)],
    updatedAt: Date.now()
  })
  await h.page.waitForTimeout(400)

  const after = await readPlaylist()
  expect(after.itemIds[0]).toBe(sepId)
  expect(after.separators, 'moving it lost the heading itself').toHaveLength(1)
})

test('it is still there after a restart', async () => {
  /*
   * The failure worth guarding. A schedule's session kinds and a theme's text
   * rectangle were both dropped by their own coercion, so the app forgot where
   * the service was and where the words went on every restart — and nothing
   * on screen said so.
   */
  const profile = h.userData
  // The library writes on a debounce; closing the app mid-write proves nothing.
  await h.page.waitForTimeout(1200)
  // The app, not the harness: closing the harness takes the profile with it.
  await h.app.close()

  h = await launch({ userData: profile })
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(600)

  const list = await readPlaylist()
  expect(list, 'the playlist itself did not survive').toBeTruthy()
  expect(list.separators?.[0].name, 'the heading did not survive a restart').toBe('Praise & Worship')
})

test('renaming it changes what the order says', async () => {
  const before = await readPlaylist()
  await invoke(h.page, 'library:savePlaylist', {
    ...before,
    separators: [{ ...before.separators![0], name: 'Thanksgiving Celebration' }],
    updatedAt: Date.now()
  })
  await h.page.waitForTimeout(300)

  expect((await readPlaylist()).separators?.[0].name).toBe('Thanksgiving Celebration')
})

test('removing it leaves nothing behind', async () => {
  const before = await readPlaylist()
  const sepId = before.separators![0].id

  await invoke(h.page, 'library:savePlaylist', {
    ...before,
    itemIds: before.itemIds.filter((id) => id !== sepId),
    separators: [],
    updatedAt: Date.now()
  })
  await h.page.waitForTimeout(300)

  const after = await readPlaylist()
  expect(after.separators ?? []).toHaveLength(0)
  expect(after.itemIds).not.toContain(sepId)
  expect(after.itemIds, 'the songs went with it').toHaveLength(3)
})
