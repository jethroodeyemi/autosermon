/**
 * The Library tab, with the playlists in it.
 *
 * The sidebar had a Playlist tab beside Library. They are now one tab: folders
 * and then playlists in one scroll above, and below, in a scroll of its own,
 * the items of whichever is chosen — a playlist's in running order, still
 * reorderable by drag. The divider between the two is the operator's to move,
 * and the app keeps where they left it.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, libraryReady, storeState, type Harness } from './helpers'
import type { Playlist, ServiceItem, Settings } from '../../src/shared/types'

let h: Harness

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})
test.afterAll(async () => {
  await h?.close()
})

/** Calls a store action in the page, as the menu bar and the palette do. */
const call =(page: Page, action: string, ...args: unknown[]): Promise<unknown> =>
  page.evaluate(
    ([name, a]) =>
      (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } })
        .__STORE__.getState()
        [name as string](...(a as unknown[])),
    [action, args] as const
  )

const top = () => h.page.locator('[data-library-region="top"]')
const bottom = () => h.page.locator('[data-library-region="bottom"]')
const listTitle = () => bottom().locator('[data-library-list-title]')
const divider = () => h.page.getByRole('separator', { name: 'Resize library lists' })

/** The names in the lower list, top to bottom, headings left out. */
const listed = (): Promise<string[]> => bottom().locator('button [class*="rowName"]').allInnerTexts()

/** The open playlist's items by name, in its saved order. */
const runningOrder = async (): Promise<string[]> => {
  const playlists = await storeState<Playlist[]>(h.page, 'playlists')
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const active = await storeState<string | null>(h.page, 'activePlaylistId')
  const playlist = playlists.find((p) => p.id === active)!
  return playlist.itemIds.map((id) => items.find((i) => i.id === id)?.name).filter((n): n is string => !!n)
}

const heightOf = async (region: () => ReturnType<Page['locator']>): Promise<number> =>
  (await region().boundingBox())?.height ?? 0

const savedSplit = async (): Promise<number | undefined> =>
  (await invoke<Settings>(h.page, 'settings:get')).panels.librarySplit?.[0]

test.describe('one tab', () => {
  test('the sidebar has Library and AI notes, and no Playlist tab', async () => {
    const tabs = h.page.locator('aside [role="tablist"]').first().getByRole('tab')
    await expect(tabs).toHaveText(['Library', 'AI notes'])
    await expect(h.page.getByRole('tab', { name: 'Library', exact: true })).toHaveAttribute('aria-selected', 'true')
  })

  test('folders come first and playlists after them, in the same scroll', async () => {
    const labels = await top().locator('[class*="sectionHead"] .label').allInnerTexts()
    expect(labels.map((l) => l.toLowerCase())).toEqual(['folders', 'playlists'])
    const active = await storeState<string>(h.page, 'activePlaylistId')
    await expect(top().locator(`[data-playlist-row="${active}"]`)).toBeVisible()
  })

  test('the open playlist is listed below, in its running order, named with its count', async () => {
    await expect(bottom()).toHaveAttribute('data-shows', 'playlist')
    const order = await runningOrder()
    expect(await listed()).toEqual(order)

    const playlists = await storeState<Playlist[]>(h.page, 'playlists')
    const active = await storeState<string>(h.page, 'activePlaylistId')
    const name = playlists.find((p) => p.id === active)!.name
    await expect(listTitle()).toHaveText(`${name} · ${order.length}`)
  })

  test('the item open in the middle is outlined in the list, like its playlist', async () => {
    const order = await runningOrder()
    const row = (name: string) => bottom().locator('button', { hasText: name }).first()
    await row(order[1]).click()
    await expect.poll(() => storeState<string>(h.page, 'activeItemId')).toBeTruthy()
    // Drawn, not only classed: the plain row's transparent border used to win over the open one's.
    const drawn = (name: string) =>
      row(name).evaluate((el) => {
        const cs = getComputedStyle(el)
        return { border: cs.borderTopColor, shadow: cs.boxShadow }
      })
    const open = await drawn(order[1])
    const other = await drawn(order[0])
    expect(open.border).not.toBe('rgba(0, 0, 0, 0)')
    expect(open.shadow).not.toBe('none')
    expect(other.shadow).toBe('none')
  })

  test('a song Auto puts up opens with it when the operator was on the one before, and is marked live', async () => {
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const [a, b, c] = (await runningOrder()).map((name) => items.find((i) => i.name === name)!)
    const row = (it: ServiceItem) => bottom().locator('button', { hasText: it.name }).first()
    // As the director does it: from the main process, not through the window's Go live.
    const show = (it: ServiceItem) =>
      invoke(h.page, 'program:show', { type: 'slide', itemId: it.id, slideIndex: 0, slide: it.slides[0] })
    const open = () => storeState<string | null>(h.page, 'activeItemId')
    const live = (it: ServiceItem) => row(it).evaluate((el) => getComputedStyle(el).boxShadow.includes('inset'))

    await row(a).click()
    await show(a)
    await show(b)
    await expect.poll(open, 'the list stayed on the song that was taken down').toBe(b.id)
    await expect.poll(() => live(b)).toBe(true)
    expect(await live(a)).toBe(false)

    // Somewhere else on purpose: the next song up does not pull the operator away.
    await row(c).click()
    await show(a)
    await expect.poll(() => live(a)).toBe(true)
    expect(await open()).toBe(c.id)

    await invoke(h.page, 'program:clear')
  })
})

test.describe('a playlist in the lower list', () => {
  test('reorders by drag, and the list follows the saved order', async () => {
    const before = await runningOrder()
    const last = before[before.length - 1]
    const row = (name: string) => bottom().locator('button', { hasText: name }).first()

    await row(last).dragTo(row(before[0]))
    await h.page.waitForTimeout(600)

    const after = await runningOrder()
    expect(after[0], `dropping "${last}" on the first row left ${JSON.stringify(after)}`).toBe(last)
    expect([...after].sort()).toEqual([...before].sort())
    expect(await listed(), 'the list does not show the order that was saved').toEqual(after)
  })

  test('the + offers a section heading', async () => {
    await bottom().getByRole('button', { name: 'Add content', exact: true }).click()
    await expect(h.page.locator('[role="menu"]')).toContainText('Section heading')
    await h.page.keyboard.press('Escape')
  })

  test('a row offers Remove from playlist, not Delete from library', async () => {
    const first = (await runningOrder())[0]
    await bottom().locator('button', { hasText: first }).first().click({ button: 'right' })
    const menu = h.page.locator('[role="menu"]').first()
    await expect(menu).toContainText('Remove from playlist')
    await expect(menu).not.toContainText('Delete from library')
    await h.page.keyboard.press('Escape')
  })
})

test.describe('choosing what is listed', () => {
  test('a folder lists its items, and choosing it again lists every item', async () => {
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const folders = await storeState<Array<{ id: string; name: string }>>(h.page, 'folders')
    const songs = folders.find((f) => f.name === 'Songs')!

    await top().getByRole('button', { name: 'Songs', exact: true }).click()
    await expect(bottom()).toHaveAttribute('data-shows', 'folder')
    const inSongs = items.filter((i) => i.folderId === songs.id).map((i) => i.name)
    await expect(listTitle()).toHaveText(`Songs · ${inSongs.length}`)
    // The listed row is outlined, not just marked by its chevron.
    await expect(top().locator('[data-listed]')).toHaveCount(1)
    await expect(top().locator('[data-listed]')).toContainText('Songs')
    expect((await listed()).sort()).toEqual([...inSongs].sort())

    // Choosing it again lists nothing — never every item in the library at once.
    await top().getByRole('button', { name: 'Songs', exact: true }).click()
    await expect(bottom()).toHaveAttribute('data-shows', 'none')
    await expect(bottom().locator('[data-library-pick]')).toHaveText('Select a folder or playlist')
    expect(await listed()).toEqual([])
    await expect(listTitle()).not.toContainText('·')
    await expect(top().locator('[data-listed]')).toHaveCount(0)
  })

  test('choosing the open playlist lists it again without moving the selected item', async () => {
    const activeItem = await storeState<string | null>(h.page, 'activeItemId')
    const active = await storeState<string>(h.page, 'activePlaylistId')
    await top().locator(`[data-playlist-row="${active}"] button`).click()
    await expect(bottom()).toHaveAttribute('data-shows', 'playlist')
    await expect(top().locator(`[data-playlist-row="${active}"]`)).toHaveAttribute('data-listed', 'true')
    expect(await storeState<string | null>(h.page, 'activeItemId')).toBe(activeItem)
  })

  test('a library item dropped on a playlist goes into that playlist, and the open one stays open', async () => {
    const active = await storeState<string>(h.page, 'activePlaylistId')
    const now = Date.now()
    await invoke(h.page, 'library:savePlaylist', {
      id: 'p93-next',
      name: '93 Next Sunday',
      itemIds: [],
      createdAt: now,
      updatedAt: now
    })
    await call(h.page, 'refreshLibrary')
    const item = (await storeState<ServiceItem[]>(h.page, 'items'))[0]
    await call(h.page, 'setLibraryView', { kind: 'folder', id: item.folderId })
    await expect(bottom()).toHaveAttribute('data-shows', 'folder')

    await bottom().locator('button', { hasText: item.name }).first().dragTo(top().locator('[data-playlist-row="p93-next"]'))

    await expect
      .poll(async () => (await storeState<Playlist[]>(h.page, 'playlists')).find((p) => p.id === 'p93-next')?.itemIds)
      .toEqual([item.id])
    expect(await storeState<string>(h.page, 'activePlaylistId'), 'filing into another service opened it').toBe(active)
  })

  test('the old Playlist tab, asked for by name, opens the running order in Library', async () => {
    await call(h.page, 'setLeftTab', 'notes')
    await expect(bottom()).toHaveCount(0)
    await call(h.page, 'setLeftTab', 'playlist')
    expect(await storeState<string>(h.page, 'leftTab')).toBe('library')
    await expect(bottom()).toHaveAttribute('data-shows', 'playlist')
  })

  test('File ▸ New Playlist, from AI notes, shows the new playlist in Library', async () => {
    await call(h.page, 'setLeftTab', 'notes')
    await call(h.page, 'setOverlay', { menuRequest: 'playlist:new' })
    const dialog = h.page.getByRole('dialog', { name: 'New playlist' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox').fill('93 Made from the menu')
    await dialog.getByRole('button', { name: 'Create' }).click()

    await expect.poll(() => storeState<string>(h.page, 'leftTab')).toBe('library')
    await expect(bottom()).toHaveAttribute('data-shows', 'playlist')
    await expect(listTitle()).toHaveText('93 Made from the menu · 0')
  })
})

test.describe('the divider', () => {
  test('is a focusable separator', async () => {
    await expect(divider()).toBeVisible()
    await expect(divider()).toHaveAttribute('tabindex', '0')
    await expect(divider()).toHaveAttribute('aria-orientation', 'horizontal')
  })

  test('dragging it changes the split, and it is kept', async () => {
    const before = await heightOf(top)
    const box = (await divider().boundingBox())!
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await h.page.mouse.down()
    // Within the room a small window has: the lists below keep their least height.
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 50, { steps: 10 })
    await h.page.mouse.up()
    await h.page.waitForTimeout(300)

    const after = await heightOf(top)
    expect(after, 'the folders and playlists did not get the room the divider was dragged to give').toBeGreaterThan(
      before + 30
    )
    const saved = await savedSplit()
    expect(saved, 'the split was not written to settings').toBeDefined()

    // A reload is a restart as far as the sidebar is concerned.
    await h.page.reload()
    await h.page.waitForSelector('header', { timeout: 20_000 })
    await libraryReady(h.page)
    await goTo(h.page, 'service')
    await h.page.waitForTimeout(600)
    expect(Math.abs((await heightOf(top)) - after), 'the split was not kept').toBeLessThan(6)
  })

  test('cannot squeeze either list out of sight', async () => {
    const box = (await divider().boundingBox())!
    await h.page.mouse.move(box.x + box.width / 2, box.y)
    await h.page.mouse.down()
    await h.page.mouse.move(box.x + box.width / 2, box.y + 2000, { steps: 8 })
    await h.page.mouse.up()
    await h.page.waitForTimeout(200)
    expect(await heightOf(bottom)).toBeGreaterThanOrEqual(120)

    const again = (await divider().boundingBox())!
    await h.page.mouse.move(again.x + again.width / 2, again.y)
    await h.page.mouse.down()
    await h.page.mouse.move(again.x + again.width / 2, again.y - 2000, { steps: 8 })
    await h.page.mouse.up()
    await h.page.waitForTimeout(200)
    expect(await heightOf(top)).toBeGreaterThanOrEqual(90)
  })

  test('moves from the keyboard, and Home puts it back', async () => {
    await divider().focus()
    const start = Number(await divider().getAttribute('aria-valuenow'))
    await h.page.keyboard.press('ArrowDown')
    await h.page.keyboard.press('ArrowDown')
    const lower = Number(await divider().getAttribute('aria-valuenow'))
    expect(lower).toBeGreaterThan(start)
    await h.page.keyboard.press('ArrowUp')
    expect(Number(await divider().getAttribute('aria-valuenow'))).toBeLessThan(lower)

    await h.page.keyboard.press('Home')
    await expect.poll(savedSplit).toBeCloseTo(0.42, 2)
  })

  test('a double-click puts it back', async () => {
    await divider().focus()
    await h.page.keyboard.press('Shift+ArrowDown')
    await expect.poll(savedSplit).not.toBeCloseTo(0.42, 2)

    await divider().dblclick()
    await expect.poll(savedSplit).toBeCloseTo(0.42, 2)
  })
})
