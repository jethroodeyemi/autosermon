/**
 * Several library rows at once, 17 Oct: in a folder's list and in a
 * playlist's running order, Shift-click picks a range and Ctrl-click (⌘ on a
 * Mac) adds or takes out one, as the slide grid does. A right-click or a drag
 * on a picked row takes them all: into a playlist, into another folder, out of
 * the running order, reordered together, or deleted together.
 */
import { expect, test, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { invoke, launch, type Harness } from './helpers'
import type { Folder, Playlist, ServiceItem } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let page: Page

const P = 'e157'
const NAMES = ['One', 'Two', 'Three', 'Four', 'Five'].map((n) => `${P} ${n}`)
let ids: string[] = []
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

const row = (id: string) => page.locator(`[data-lib-item="${id}"]:visible`)
const picked = (): Promise<string[]> =>
  page.locator('[data-lib-item][data-picked]:visible').evaluateAll((els) => els.map((el) => el.getAttribute('data-lib-item') ?? ''))
const playlistIds = async (id: string): Promise<string[]> => (await snapshot()).playlists.find((p) => p.id === id)?.itemIds ?? []

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
  for (const f of [
    { id: `${P}-hymns`, name: `${P} Hymns`, parentId: null },
    { id: `${P}-other`, name: `${P} Other`, parentId: null }
  ] satisfies Folder[]) {
    await invoke(page, 'library:saveFolder', f)
  }
  ids = []
  for (const name of NAMES) {
    const item: ServiceItem = {
      id: makeId(),
      kind: 'song',
      name,
      color: '#e0407a',
      slides: [textSlide(`${name} line`)],
      arrangement: null,
      folderId: `${P}-hymns`,
      themeId: null,
      tags: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(page, 'library:saveItem', item)
    ids.push(item.id)
  }
  const sunday: Playlist = { id: `${P}-sunday`, name: `${P} Sunday`, itemIds: [], createdAt: Date.now(), updatedAt: Date.now() }
  await invoke(page, 'library:savePlaylist', sunday)
  await store('refreshLibrary')
  await store('setScreen', 'service')
  await store('setLeftTab', 'library')
  await store('setLibraryView', { kind: 'folder', id: `${P}-hymns` })
  await expect(row(ids[4]!)).toBeVisible()
})

test.afterAll(async () => {
  await h?.close()
})

test('Shift picks a range and Ctrl (⌘) adds or takes out one, without opening them', async () => {
  await row(ids[0]!).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { activeItemId: string } } }).__STORE__.getState().activeItemId)).toBe(ids[0])
  await row(ids[2]!).click({ modifiers: ['Shift'] })
  await expect.poll(picked).toEqual(ids.slice(0, 3))
  await row(ids[4]!).click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(picked).toEqual([ids[0], ids[1], ids[2], ids[4]])
  await row(ids[1]!).click({ modifiers: ['ControlOrMeta'] })
  await expect.poll(picked).toEqual([ids[0], ids[2], ids[4]])
  // Picking opened nothing: the first is still the one open.
  expect(await page.evaluate(() => (window as unknown as { __STORE__: { getState: () => { activeItemId: string } } }).__STORE__.getState().activeItemId)).toBe(ids[0])
  // A plain click is one row again.
  await row(ids[3]!).click()
  await expect.poll(picked).toEqual([])
})

test('a right-click on a picked row adds them all to a playlist, and the keys pick all and let go', async () => {
  await row(ids[0]!).click()
  await row(ids[2]!).click({ modifiers: ['Shift'] })
  await row(ids[1]!).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to playlist' }).hover()
  await page.getByRole('menu', { name: 'Add to playlist' }).getByRole('menuitemcheckbox', { name: `${P} Sunday` }).click()
  await expect.poll(() => playlistIds(`${P}-sunday`)).toEqual(ids.slice(0, 3))

  await row(ids[0]!).press('ControlOrMeta+a')
  await expect.poll(picked).toEqual(ids)
  await row(ids[0]!).press('Escape')
  await expect.poll(picked).toEqual([])
})

test('picked rows dragged onto a playlist go in together, and onto a folder move there', async () => {
  await row(ids[3]!).click()
  await row(ids[4]!).click({ modifiers: ['Shift'] })
  await row(ids[4]!).dragTo(page.locator(`[data-playlist-row="${P}-sunday"]:visible`))
  await expect.poll(() => playlistIds(`${P}-sunday`)).toEqual(ids)

  await row(ids[3]!).click()
  await row(ids[4]!).click({ modifiers: ['Shift'] })
  await row(ids[3]!).dragTo(page.locator(`[data-library-folder="${P}-other"]:visible`))
  await expect
    .poll(async () => (await snapshot()).items.filter((i) => ids.slice(3).includes(i.id)).map((i) => i.folderId))
    .toEqual([`${P}-other`, `${P}-other`])
  await expect(row(ids[3]!)).toHaveCount(0)
})

test('in a running order, picked rows move together and come out together', async () => {
  // A short window (the Mac runner's) shows four of the five rows, and a drag that has to scroll the list misses: a taller one, put back after.
  const bounds = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())
  await h.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]!.setBounds({ ...b, y: 0, height: Math.max(b.height, 1000) }), bounds)
  await store('setActivePlaylist', `${P}-sunday`)
  await store('setLibraryView', { kind: 'playlist' })
  await expect(row(ids[4]!)).toBeVisible()
  await row(ids[4]!).scrollIntoViewIfNeeded()
  // Four and Five, dragged above One.
  await row(ids[3]!).click()
  await row(ids[4]!).click({ modifiers: ['Shift'] })
  const box = (await row(ids[0]!).boundingBox())!
  if (process.platform === 'darwin') {
    // The Mac runner's pointer drags pick up the row above the one aimed at: the same drag, made of its events.
    const carried = await page.evaluateHandle(() => new DataTransfer())
    await row(ids[3]!).dispatchEvent('dragstart', { dataTransfer: carried })
    const at = { clientX: box.x + 20, clientY: box.y + 3 }
    await row(ids[0]!).dispatchEvent('dragover', { dataTransfer: carried, ...at })
    await row(ids[0]!).dispatchEvent('drop', { dataTransfer: carried, ...at })
    await row(ids[3]!).dispatchEvent('dragend', { dataTransfer: carried }).catch(() => undefined)
  } else {
    await row(ids[3]!).dragTo(row(ids[0]!), { targetPosition: { x: 20, y: 3 } })
  }
  await expect.poll(() => playlistIds(`${P}-sunday`)).toEqual([ids[3], ids[4], ids[0], ids[1], ids[2]])
  expect(box.height).toBeGreaterThan(0)

  await row(ids[0]!).click()
  await row(ids[1]!).click({ modifiers: ['ControlOrMeta'] })
  await row(ids[1]!).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove 2 from playlist' }).click()
  await expect.poll(() => playlistIds(`${P}-sunday`)).toEqual([ids[3], ids[4], ids[2]])
  // The key the menu names does it too: Delete, or a Mac keyboard's ⌫ (Backspace) for rows picked.
  const mac = process.platform === 'darwin'
  if (mac) {
    // A row clicked, not picked: ⌫ stays the previous slide, and the song stays in the service.
    await row(ids[2]!).click()
    await row(ids[2]!).press('Backspace')
    await page.waitForTimeout(300)
    expect(await playlistIds(`${P}-sunday`)).toEqual([ids[3], ids[4], ids[2]])
    // ⌘-click on the row shown selected takes it out of what is picked, as in Finder: Shift-click from it picks it alone.
    await row(ids[2]!).click({ modifiers: ['Shift'] })
    await expect.poll(picked).toEqual([ids[2]])
  } else {
    await row(ids[2]!).click({ modifiers: ['ControlOrMeta'] })
  }
  await row(ids[2]!).press(mac ? 'Backspace' : 'Delete')
  await expect.poll(() => playlistIds(`${P}-sunday`)).toEqual([ids[3], ids[4]])
  // Out of the service, still in the library.
  expect((await snapshot()).items.filter((i) => ids.includes(i.id))).toHaveLength(5)
  await h.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]!.setBounds(b), bounds)
})

test('Delete asks once for every picked item, and they go to Recovery', async () => {
  await store('setLibraryView', { kind: 'folder', id: `${P}-hymns` })
  await expect(row(ids[0]!)).toBeVisible()
  await row(ids[0]!).click()
  await row(ids[1]!).click({ modifiers: ['ControlOrMeta'] })
  await row(ids[1]!).press('Delete')
  const dialog = page.getByRole('dialog', { name: 'Delete from library' })
  await expect(dialog).toContainText('Delete 2 presentations and their 2 slides?')
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await expect.poll(async () => (await snapshot()).items.filter((i) => ids.slice(0, 2).includes(i.id)).length).toBe(0)
  const deleted = (await snapshot()).deleted.map((d) => d.id)
  expect(deleted).toEqual(expect.arrayContaining(ids.slice(0, 2)))
})
