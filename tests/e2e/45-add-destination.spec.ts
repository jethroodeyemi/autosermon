/**
 * "Add as slide" asks where the slide goes.
 *
 * It used to decide: into whatever item happened to be selected, or into an
 * item it invented on the spot. During a sermon that meant a verse landed
 * inside last week's song, or in a stray "Scripture" item nobody had asked
 * for and nobody found until it was on the wall.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Folder, Playlist, ServiceItem } from '../../src/shared/types'

let h: Harness

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'bible')
})
test.afterAll(async () => {
  await h?.close()
})

/** Loads a chapter and right-clicks a verse to reach "Add as slide". */
async function addFirstVerseAsSlide(): Promise<void> {
  await h.page.evaluate(async () => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setVerseTab: (t: string) => void; loadChapter: (r: string) => Promise<void> } }
    }).__STORE__
    store.getState().setVerseTab('bible')
    await store.getState().loadChapter('Genesis 1')
  })
  await h.page.waitForSelector('text=In the beginning God created', { timeout: 10_000 })
  await h.page.click('text=In the beginning God created', { button: 'right' })
  await h.page.click('[role="menu"] >> text="Add as slide"')
  await h.page.waitForSelector('text=Library folder', { timeout: 5000 })
}

test('adding a verse as a slide asks for a folder and a playlist first', async () => {
  await addFirstVerseAsSlide()

  // Nothing has been written yet: the dialog is a question, not a receipt.
  const before = await snapshot()
  expect(before.items.some((i) => i.name === '45 Sermon slides')).toBe(false)

  const folders = before.folders
  const scripture = folders.find((f) => f.name === 'Scripture') ?? folders[0]
  await h.page.selectOption('select[aria-label="Library folder"]', scripture.id)
  await h.page.fill('input[aria-label="Presentation name"]', '45 Sermon slides')
  await h.page.selectOption('select[aria-label="Playlist"]', before.playlists[0].id)
  await h.page.click('button:has-text("Add slide")')

  await expect(h.page.locator('text=Library folder')).toHaveCount(0, { timeout: 5000 })

  const after = await snapshot()
  const made = after.items.find((i) => i.name === '45 Sermon slides')
  expect(made, 'the slide went nowhere the operator could name').toBeDefined()
  expect(made!.folderId, 'the item ignored the folder that was chosen').toBe(scripture.id)
  expect(made!.slides.length).toBe(1)
  expect(
    after.playlists[0].itemIds,
    'the item was not added to the playlist that was chosen'
  ).toContain(made!.id)
})

test('cancelling adds nothing at all', async () => {
  const before = await snapshot()
  await addFirstVerseAsSlide()
  await h.page.click('button:has-text("Cancel")')
  await expect(h.page.locator('text=Library folder')).toHaveCount(0, { timeout: 5000 })

  const after = await snapshot()
  expect(after.items.length, 'cancelling still created an item').toBe(before.items.length)
  expect(
    after.items.reduce((n, i) => n + i.slides.length, 0),
    'cancelling still added a slide'
  ).toBe(before.items.reduce((n, i) => n + i.slides.length, 0))
})

test('a second verse can go into the item the first one made', async () => {
  const target = (await snapshot()).items.find((i) => i.name === '45 Sermon slides')!
  await addFirstVerseAsSlide()

  await h.page.selectOption('select[aria-label="Library folder"]', target.folderId!)
  await h.page.selectOption('select[aria-label="Presentation"]', target.id)
  await h.page.click('button:has-text("Add slide")')
  await expect(h.page.locator('text=Library folder')).toHaveCount(0, { timeout: 5000 })

  const after = (await snapshot()).items.find((i) => i.id === target.id)!
  expect(after.slides.length, 'the second verse did not land in the item that was picked').toBe(
    target.slides.length + 1
  )
  expect(
    (await snapshot()).items.filter((i) => i.name === '45 Sermon slides').length,
    'picking an existing item made a duplicate instead'
  ).toBe(1)
})

test('choosing no playlist files the item in the library only', async () => {
  const before = await snapshot()
  await addFirstVerseAsSlide()

  const songs = before.folders.find((f) => f.name === 'Songs') ?? before.folders[0]
  await h.page.selectOption('select[aria-label="Library folder"]', songs.id)
  await h.page.fill('input[aria-label="Presentation name"]', '45 Library only')
  await h.page.selectOption('select[aria-label="Playlist"]', ' none')
  await h.page.click('button:has-text("Add slide")')
  await expect(h.page.locator('text=Library folder')).toHaveCount(0, { timeout: 5000 })
  // The write is a round trip through the main process; wait for it to land.
  await expect
    .poll(async () => (await snapshot()).items.some((i) => i.name === '45 Library only'), { timeout: 6000 })
    .toBe(true)

  const after = await snapshot()
  const made = after.items.find((i) => i.name === '45 Library only')!
  expect(made.folderId).toBe(songs.id)
  for (const playlist of after.playlists) {
    expect(playlist.itemIds, `"${playlist.name}" got an item that was meant for the library only`).not.toContain(
      made.id
    )
  }
})

test('+ Add content asks where a new presentation is filed', async () => {
  /*
   * "New presentation" (once "Blank presentation") used to make an item with no folder and append it to
   * whichever playlist happened to be open — two decisions taken on the
   * operator's behalf, both of which they then had to undo.
   */
  await goTo(h.page, 'service')
  const before = await snapshot()

  await h.page.click('button:has-text("+ Add content")')
  await h.page.click('[role="menu"] >> text="New presentation"')
  await h.page.waitForSelector('text=Library folder', { timeout: 5000 })

  expect(
    (await snapshot()).items.length,
    'the item was made before the operator said where it goes'
  ).toBe(before.items.length)

  const presentations = before.folders.find((f) => f.name === 'Presentations') ?? before.folders[0]
  await h.page.selectOption('select[aria-label="Library folder"]', presentations.id)
  await h.page.selectOption('select[aria-label="Playlist"]', ' none')
  await h.page.click('button:has-text("Continue")')

  await expect
    .poll(async () => (await snapshot()).items.length, { timeout: 6000 })
    .toBe(before.items.length + 1)

  const after = await snapshot()
  const made = after.items.find((i) => !before.items.some((b) => b.id === i.id))!
  expect(made.folderId, 'the new presentation ignored the folder that was chosen').toBe(presentations.id)
  for (const playlist of after.playlists) {
    expect(playlist.itemIds, `"${playlist.name}" got an item nobody put there`).not.toContain(made.id)
  }

  await invoke(h.page, 'library:deleteItem', made.id)
  await goTo(h.page, 'bible')
})

test('removing an item from a playlist leaves it in the library', async () => {
  const snap = await snapshot()
  const playlist = snap.playlists[0]
  const itemId = playlist.itemIds[0]
  expect(itemId, 'the sample playlist is empty, so there is nothing to remove').toBeDefined()

  await goTo(h.page, 'service')
  await h.page.evaluate(
    ([pid, id]) => {
      const store = (window as unknown as {
        __STORE__: {
          getState: () => {
            playlists: Array<{ id: string; itemIds: string[] }>
            savePlaylist: (p: unknown) => Promise<void>
          }
        }
      }).__STORE__
      const pl = store.getState().playlists.find((p) => p.id === pid)!
      return store.getState().savePlaylist({ ...pl, itemIds: pl.itemIds.filter((x) => x !== id) })
    },
    [playlist.id, itemId] as const
  )
  await h.page.waitForTimeout(300)

  const after = await snapshot()
  expect(after.playlists.find((p) => p.id === playlist.id)!.itemIds).not.toContain(itemId)
  expect(
    after.items.some((i) => i.id === itemId),
    'taking an item out of a running order deleted it from the library'
  ).toBe(true)

  await goTo(h.page, 'bible')
})

test('adding a slide shows a success toast and makes the new item active', async () => {
  await addFirstVerseAsSlide()
  const before = await snapshot()
  const scripture = before.folders.find((f) => f.name === 'Scripture') ?? before.folders[0]
  await h.page.selectOption('select[aria-label="Library folder"]', scripture.id)
  await h.page.fill('input[aria-label="Presentation name"]', '45 Toast item')
  await h.page.selectOption('select[aria-label="Playlist"]', ' none')
  await h.page.click('button:has-text("Add slide")')

  await expect(h.page.locator('.pretty').filter({ hasText: 'Slide added to' }).last()).toBeVisible()
  const made = (await snapshot()).items.find((i) => i.name === '45 Toast item')
  expect(made, 'the toast appeared but the item was never made').toBeDefined()
  await expect.poll(() => storeState<string | null>(h.page, 'activeItemId'), 'the new item was not made active').toBe(made!.id)
})

/**
 * Rejects the very next `library:saveItem`, then goes back to behaving as
 * normal: one failure is enough to prove the error path, and leaves the rest
 * of the app, and the tests after this one, alone.
 */
async function failNextSave(): Promise<void> {
  await h.app.evaluate(({ ipcMain }) => {
    type Handler = (e: unknown, key: string, ...args: unknown[]) => unknown
    const g = globalThis as unknown as { __refuse45?: boolean; __wrapped45?: boolean }
    g.__refuse45 = true
    if (g.__wrapped45) return
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
    const real = map.get('autosermon:invoke')
    if (!real) throw new Error('the invoke handler is not where the test looks for it')
    map.set('autosermon:invoke', (e, key, ...args) => {
      if (g.__refuse45 && key === 'library:saveItem') {
        g.__refuse45 = false
        return Promise.reject(new Error('The disk is full.'))
      }
      return real(e, key, ...args)
    })
    g.__wrapped45 = true
  })
}

test('a save that fails while adding a slide shows an error toast, and makes nothing', async () => {
  await addFirstVerseAsSlide()
  const before = await snapshot()
  const scripture = before.folders.find((f) => f.name === 'Scripture') ?? before.folders[0]
  await h.page.selectOption('select[aria-label="Library folder"]', scripture.id)
  await h.page.fill('input[aria-label="Presentation name"]', '45 Failed item')
  await h.page.selectOption('select[aria-label="Playlist"]', ' none')
  await failNextSave()
  await h.page.click('button:has-text("Add slide")')

  await expect(h.page.locator('.pretty').filter({ hasText: 'Could not add the slide' }).last()).toBeVisible()
  expect(
    (await snapshot()).items.some((i) => i.name === '45 Failed item'),
    'a save that failed still left an item behind'
  ).toBe(false)
})
