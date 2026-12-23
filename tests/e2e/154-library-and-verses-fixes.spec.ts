/**
 * From the desk, 12 Oct.
 *
 * - On the Bible screen the arrows are the verses': → and ← put the next and
 *   previous verse up (they stepped the presentation's slides), ↑ ↓ move the
 *   chapter browser wherever the focus is, and with a verse up the verse
 *   they reach goes up too, without Enter.
 * - Search adds the highlighted song to the open playlist (Ctrl+Enter), and an
 *   item opened from it is in view in the library.
 * - A built-in folder can be deleted: it and what it holds go to Recovery,
 *   and it does not come straight back.
 * - Library folders are A to Z; playlists have folders, and are dragged into
 *   the order the church wants.
 * - The session editor's lists are searchable and grouped, with no
 *   "Service playlist".
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Folder, Playlist, PlaylistFolder, ProgramState, Schedule, ServiceItem, Verse } from '../../src/shared/types'
import { SCHEDULE_VERSION, segmentKind } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness
let page: Page

const P = 'e154'
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(page, 'library:snapshot')
const program = (): Promise<ProgramState> => invoke<ProgramState>(page, 'program:state')
type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

const song = (name: string, folderId: string | null): ServiceItem => ({
  id: makeId(),
  kind: 'song',
  name,
  color: '#e0407a',
  slides: ['First line here', 'Second line here'].map((t) => textSlide(t)),
  arrangement: null,
  folderId,
  themeId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  page = h.page
})

test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------------ verses */

test('on the Bible screen → and ← put the next and previous verse up, and never the deck’s slides', async () => {
  // A deck slide up first: the arrows used to move it on.
  const { items } = await snapshot()
  const deck = items.find((i) => i.slides.length > 2)!
  await invoke(page, 'program:show', { type: 'slide', itemId: deck.id, slideIndex: 0, slide: deck.slides[0] })
  // The Bible screen without a click: the first click after a launch can wait on a window still being drawn.
  await store('setScreen', 'verses')
  await store('setVerseTab', 'bible')
  await store('loadChapter', 'John 3')
  await page.locator('header').click({ position: { x: 5, y: 5 } }).catch(() => undefined)

  // Nothing of scripture up: → moves the browser's selection, and the slide stays as it was.
  const before = await storeState<number>(page, 'currentVerseIndex')
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => storeState<number>(page, 'currentVerseIndex')).toBe(before + 1)
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => storeState<number>(page, 'currentVerseIndex')).toBe(before + 2)
  expect((await program()).content).toMatchObject({ type: 'slide', slideIndex: 0 })

  // A verse up: the one beside it goes up.
  const john = await invoke<Verse[]>(page, 'bible:verses', 'KJV', { book: 'John', bookIndex: 43, chapter: 3, verse: 36 })
  await invoke(page, 'program:show', { type: 'scripture', verses: john, ref: 'John 3:36', translation: 'KJV' })
  await page.keyboard.press('ArrowRight')
  // On into the next chapter at the end of this one.
  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'scripture', ref: 'John 4:1' })
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await program()).content).toMatchObject({ type: 'scripture', ref: 'John 3:36' })
  await page.keyboard.press('PageDown')
  await expect.poll(async () => (await program()).content).toMatchObject({ ref: 'John 4:1' })
  await invoke(page, 'program:clear')
})

test('with a verse up, ↓ and ↑ in the chapter browser put the verse they reach up, without Enter', async () => {
  await store('setScreen', 'verses')
  await store('setVerseTab', 'bible')
  await store('loadChapter', 'Psalm 23')
  await expect.poll(async () => (await storeState<Verse[]>(page, 'chapterVerses')).length).toBe(6)
  const refs = (await storeState<Verse[]>(page, 'chapterVerses')).map((v) => v.ref)
  const first = (await storeState<Verse[]>(page, 'chapterVerses'))[0]!
  await invoke(page, 'program:show', { type: 'scripture', verses: [first], ref: first.ref, translation: first.translation })
  // The browser follows the verse up.
  await expect.poll(() => storeState<number>(page, 'currentVerseIndex')).toBe(0)
  await page.locator('header').click({ position: { x: 5, y: 5 } }).catch(() => undefined)

  const up = async (): Promise<string | undefined> => {
    const c = (await program()).content
    return c?.type === 'scripture' ? c.ref : undefined
  }
  await page.keyboard.press('ArrowDown')
  await expect.poll(up).toBe(refs[1])
  await page.keyboard.press('ArrowDown')
  await expect.poll(up).toBe(refs[2])
  await page.keyboard.press('ArrowUp')
  await expect.poll(up).toBe(refs[1])

  // The same from the list itself, and End and Home.
  const list = page.getByRole('group', { name: /arrow keys move/i })
  await list.focus()
  await list.press('ArrowDown')
  await expect.poll(up).toBe(refs[2])
  await list.press('End')
  await expect.poll(up).toBe(refs[5])
  await list.press('Home')
  await expect.poll(up).toBe(refs[0])
  expect(await storeState<number>(page, 'currentVerseIndex')).toBe(0)

  // Taken down, the arrows only select again.
  await invoke(page, 'program:clear')
  await list.press('ArrowDown')
  await expect.poll(() => storeState<number>(page, 'currentVerseIndex')).toBe(1)
  expect((await program()).content).toBeNull()
})

/* ------------------------------------------------------------------ search */

test('search adds the highlighted song to the open playlist, and opens an item with its row in view', async () => {
  await goTo(page, 'service')
  const folder: Folder = { id: `${P}-deep`, name: `${P} Deep folder`, parentId: null }
  await invoke(page, 'library:saveFolder', folder)
  const filler = Array.from({ length: 60 }, (_, i) => song(`${P} filler ${String(i).padStart(2, '0')}`, folder.id))
  const target = song(`${P} zz Found by search`, folder.id)
  for (const item of [...filler, target]) await invoke(page, 'library:saveItem', item)
  const list: Playlist = { id: `${P}-list`, name: `${P} Sunday`, itemIds: [], createdAt: Date.now(), updatedAt: Date.now() }
  await invoke(page, 'library:savePlaylist', list)
  await store('refreshLibrary')
  await store('setActivePlaylist', list.id)

  await page.keyboard.press('ControlOrMeta+k')
  const box = page.getByRole('dialog', { name: 'Search the library' })
  await box.getByRole('combobox').fill(`${P} zz Found`)
  await expect(box.getByRole('option').first()).toContainText(`${P} zz Found by search`)
  await expect(box).toContainText('add to playlist')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === list.id)?.itemIds).toEqual([target.id])
  // Still open for the next one; again is "already in".
  await expect(box).toBeVisible()
  // The words searched are selected, so the next name typed replaces them.
  const words = `${P} zz Found`
  const selected = (): Promise<{ focused: boolean; start: number | null; end: number | null; value: string }> =>
    box.getByRole('combobox').evaluate((el: HTMLInputElement) => ({
      focused: document.activeElement === el,
      start: el.selectionStart,
      end: el.selectionEnd,
      value: el.value
    }))
  await expect.poll(selected).toEqual({ focused: true, start: 0, end: words.length, value: words })
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByRole('status').filter({ hasText: `Already in “${P} Sunday”` })).toBeVisible()

  // Opened while the open playlist holds it: its row there.
  await page.keyboard.press('Enter')
  await expect(box).toBeHidden()
  await expect.poll(() => storeState<string>(page, 'activeItemId')).toBe(target.id)
  await expect(page.locator(`[data-lib-item="${target.id}"]`)).toBeInViewport()

  // One the playlist does not hold, far down a long folder: the folder is listed, scrolled to it.
  const far = filler[filler.length - 1]!
  await page.keyboard.press('ControlOrMeta+k')
  await box.getByRole('combobox').fill(far.name)
  await expect(box.getByRole('option').first()).toContainText(far.name)
  await page.keyboard.press('Enter')
  await expect.poll(() => storeState<string>(page, 'activeItemId')).toBe(far.id)
  await expect.poll(() => storeState<{ kind: string; id?: string }>(page, 'libraryView')).toEqual({ kind: 'folder', id: folder.id })
  await expect(page.locator(`[data-lib-item="${far.id}"]`)).toBeInViewport()
})

/* ----------------------------------------------------------------- folders */

const folderRow = (name: string): Locator =>
  page.locator('[data-folder-depth]').filter({ has: page.getByText(name, { exact: true }) }).first()

test('library folders are A to Z', async () => {
  for (const name of [`${P} Zeta`, `${P} alpha`, `${P} Mid 10`, `${P} Mid 9`]) {
    await invoke(page, 'library:saveFolder', { id: makeId(), name, parentId: null })
  }
  await store('refreshLibrary')
  const names = await page.locator('[data-folder-depth="0"] [class*="rowName"]').allTextContents()
  const mine = names.filter((n) => n.startsWith(P) && n !== `${P} Deep folder`)
  expect(mine).toEqual([`${P} alpha`, `${P} Mid 9`, `${P} Mid 10`, `${P} Zeta`])
})

test('a built-in folder is deleted with what it holds, into Recovery, and stays deleted', async () => {
  const before = await snapshot()
  const presentations = before.folders.find((f) => f.name === 'Presentations')!
  const held = before.items.filter((i) => i.folderId === presentations.id).length
  expect(held, 'the new library has its sample presentations').toBeGreaterThan(0)

  await folderRow('Presentations').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete folder' })
  await expect(confirm).toContainText(`Delete “Presentations” and its ${held} presentation`)
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect.poll(async () => (await snapshot()).folders.some((f) => f.name === 'Presentations')).toBe(false)
  // Not made again a moment later, nor its items re-filed.
  await page.waitForTimeout(1000)
  const after = await snapshot()
  expect(after.folders.some((f) => f.name === 'Presentations'), 'the folder came back').toBe(false)
  expect(after.items.some((i) => i.folderId === presentations.id)).toBe(false)
  expect(after.deleted.find((d) => d.id === presentations.id)).toMatchObject({ kind: 'folder', count: held })

  // Restored from Recovery, whole.
  await invoke(page, 'library:restoreItem', presentations.id)
  await store('refreshLibrary')
  const back = await snapshot()
  expect(back.folders.some((f) => f.id === presentations.id)).toBe(true)
  expect(back.items.filter((i) => i.folderId === presentations.id).length).toBe(held)
})

/* --------------------------------------------------------------- playlists */

test('playlist folders: made from +, a playlist dragged into one, and the order dragged into place', async () => {
  await goTo(page, 'service')
  const a: Playlist = { id: `${P}-a`, name: `${P} A`, itemIds: [], createdAt: Date.now(), updatedAt: Date.now() }
  const b: Playlist = { id: `${P}-b`, name: `${P} B`, itemIds: [], createdAt: Date.now(), updatedAt: Date.now() }
  for (const p of [a, b]) await invoke(page, 'library:savePlaylist', p)
  await store('refreshLibrary')

  await page.getByRole('button', { name: 'New playlist or folder' }).click()
  await page.getByRole('menuitem', { name: 'New playlist folder' }).click()
  const prompt = page.getByRole('dialog', { name: 'New playlist folder' })
  await prompt.getByRole('textbox').fill(`${P} October`)
  await prompt.getByRole('button', { name: 'Create' }).click()
  await expect.poll(async () => (await snapshot()).playlistFolders.find((f) => f.name === `${P} October`)).toBeTruthy()
  const october = (await snapshot()).playlistFolders.find((f) => f.name === `${P} October`) as PlaylistFolder
  const folderRowEl = page.locator(`[data-playlist-folder-row="${october.id}"]`)
  await expect(folderRowEl).toBeVisible()
  // A short window (the Mac runner's) shows three playlists: a taller one, and room for them all, so no drag has to scroll.
  const bounds = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())
  await h.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]!.setBounds({ ...b, y: 0, height: Math.max(b.height, 1000) }), bounds)
  const divider = page.locator('[data-library-split]:visible')
  for (let i = 0; i < 6; i++) await divider.press('Shift+ArrowDown')
  await page.locator(`[data-playlist-row="${b.id}"]`).scrollIntoViewIfNeeded()
  for (const id of [a.id, b.id]) await expect(page.locator(`[data-playlist-row="${id}"]`)).toBeInViewport()
  await expect(folderRowEl).toBeInViewport()

  // Into the folder: its middle.
  const box = (await folderRowEl.boundingBox())!
  await page.locator(`[data-playlist-row="${a.id}"]`).dragTo(folderRowEl, { targetPosition: { x: 20, y: box.height / 2 } })
  await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === a.id)?.folderId).toBe(october.id)
  await expect(page.locator(`[data-playlist-row="${a.id}"]`)).toHaveCSS('margin-left', '16px')

  // B above the folder: its top edge.
  await page.locator(`[data-playlist-row="${b.id}"]`).dragTo(folderRowEl, { targetPosition: { x: 20, y: 2 } })
  await expect
    .poll(async () => {
      const s = await snapshot()
      const pb = s.playlists.find((p) => p.id === b.id)
      const f = s.playlistFolders.find((x) => x.id === october.id)
      return pb?.position !== undefined && f?.position !== undefined && pb.position < f.position
    })
    .toBe(true)
  const rows = await page.locator('[data-playlist-row], [data-playlist-folder-row]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-playlist-row') ?? `folder:${el.getAttribute('data-playlist-folder-row')}`)
  )
  expect(rows.indexOf(b.id)).toBeLessThan(rows.indexOf(`folder:${october.id}`))
  expect(rows.indexOf(`folder:${october.id}`)).toBeLessThan(rows.indexOf(a.id))

  // Closed, what it holds is hidden.
  await folderRowEl.getByRole('button').click()
  await expect(page.locator(`[data-playlist-row="${a.id}"]`)).toHaveCount(0)
  await folderRowEl.getByRole('button').click()
  await expect(page.locator(`[data-playlist-row="${a.id}"]`)).toBeVisible()

  // Deleted with its playlist, which goes to Recovery.
  await folderRowEl.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete playlist folder' })
  await expect(confirm).toContainText(`Delete “${P} October” and its 1 playlist?`)
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect.poll(async () => (await snapshot()).playlists.some((p) => p.id === a.id)).toBe(false)
  expect((await snapshot()).deleted.some((d) => d.id === a.id && d.kind === 'playlist')).toBe(true)
  // The divider and the window back as they were, for what follows.
  await divider.press('Home')
  await h.app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows()[0]!.setBounds(b), bounds)
})

/* ------------------------------------------------------------ the session */

test('the session editor’s lists are searchable, grouped by folder, and offer no "Service playlist"', async () => {
  const { items, folders } = await snapshot()
  const song1 = items.find((i) => i.kind === 'song')!
  const songs: Playlist = { id: `${P}-songs`, name: `${P} Opening worship`, itemIds: [song1.id], createdAt: Date.now(), updatedAt: Date.now() }
  await invoke(page, 'library:savePlaylist', songs)
  const schedule: Schedule = {
    id: `${P}-schedule`,
    name: `${P} Service`,
    sessions: [
      { id: `${P}-praise`, name: 'Praise & Worship', start: '09:00', duration: 900, kind: segmentKind('Praise & Worship'), triggerItemId: null, triggerSlideIndex: null, triggered: false }
    ],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    version: SCHEDULE_VERSION
  }
  await goTo(page, 'timer')
  await page.evaluate(async (sch) => {
    await (window as unknown as { __STORE__: { getState: () => { saveSchedule: (s: unknown) => Promise<void> } } }).__STORE__.getState().saveSchedule(sch)
  }, schedule)
  const row = page.locator('[role="row"]', { hasText: 'Praise & Worship' }).first()
  await row.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit session' })

  const picker = dialog.getByRole('combobox', { name: 'Presentation or playlist', exact: true })
  await expect(picker).toHaveText('None')
  await picker.click()
  const list = page.getByRole('listbox', { name: 'Presentation or playlist' })
  await expect(list.getByRole('option').filter({ hasText: 'Service playlist' })).toHaveCount(0)
  // The playlists, then every presentation under its library folder.
  await expect(list.locator(`[data-value="playlist:${songs.id}"]`)).toHaveCount(1)
  await expect(list.locator(`[data-value="item:${song1.id}"]`)).toHaveCount(1)
  await expect(list).toContainText(folders.find((f) => f.id === song1.folderId)!.name)
  await page.getByRole('textbox', { name: 'Search presentation or playlist' }).fill('opening wor')
  await expect(list.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(picker).toHaveAttribute('data-value', `playlist:${songs.id}`)
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Save session' }).click()
  await expect
    .poll(async () => (await snapshot()).schedules.find((s) => s.id === schedule.id)?.sessions[0]?.playlistId)
    .toBe(songs.id)
})
