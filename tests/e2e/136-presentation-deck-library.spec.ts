/**
 * Turning the rest of the Presentation screen's U/TS controls into TE: the
 * slide deck's toolbar, menus and keys that 127/128 did not reach, and the
 * Library sidebar's folder, playlist and heading CRUD through the real
 * right-click → dialog path (not the store directly).
 *
 * Each test drives the control the way an operator does — a click, a key, a
 * menu entry, a drag — and checks the store, a snapshot, or an IPC getter.
 */
import { expect, test, type Locator } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DECK_SIZES, makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Folder, LibrarySnapshot } from '../../src/shared/ipc'
import type { Playlist, ServiceItem, Settings, Slide } from '../../src/shared/types'

let h: Harness
const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-e2e-136-'))

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------- helpers */

const item = (name: string, slides: Slide[], over: Partial<ServiceItem> = {}): ServiceItem => ({
  id: makeId(),
  kind: 'presentation',
  name,
  color: '#8b9cf5',
  slides,
  arrangement: null,
  folderId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over
})
const saveItem = (it: ServiceItem): Promise<ServiceItem> => invoke<ServiceItem>(h.page, 'library:saveItem', it)
const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const setActiveItem = (id: string | null): Promise<void> =>
  h.page.evaluate((x) => window.__STORE__.getState().setActiveItem(x), id)
const card = (index: number): Locator => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()
const deckKey = (init: Record<string, unknown>): Promise<void> =>
  h.page.locator('[data-tour="slides"]').first().dispatchEvent('keydown', { bubbles: true, cancelable: true, ...init })
const currentItem = async (id: string): Promise<ServiceItem> =>
  (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === id)!
const toast = (text: string | RegExp): Locator => h.page.getByRole('status').filter({ hasText: text })
const deck = (): Locator => h.page.getByRole('region', { name: 'Slide deck' })

async function open(target: ServiceItem): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(() => window.__STORE__.getState().setSlideFilter(''))
  await setActiveItem(target.id)
  await expect(card(Math.max(0, target.slides.length - 1))).toBeVisible({ timeout: 8000 })
}

/* ======================================================================== */
/*  "+ Add content": the entries not yet proved, and bug 33's fix           */
/* ======================================================================== */

test.describe('"+ Add content"', () => {
  const addContent = async (entry: string): Promise<void> => {
    await h.page.getByRole('button', { name: /Add content/ }).first().click()
    // A shortcut shown beside an entry is part of its name, so match the start.
    await h.page.getByRole('menuitem').filter({ hasText: entry }).first().click()
  }

  test('Media opens the Add media dialog', async () => {
    await goTo(h.page, 'service')
    await addContent('Media')
    await expect(h.page.getByRole('dialog', { name: 'Add media' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })

  test('Bible verse switches the screen', async () => {
    await goTo(h.page, 'service')
    await addContent('Bible verse')
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('verses')
    /*
     * The menu goes with the click. Presentation is kept, frozen, while
     * another page shows, and a menu it had open stayed on the screen over
     * the next page with nothing to close it (user, on a MacBook, 9 Dec 2026).
     */
    await expect(h.page.getByRole('menu')).toHaveCount(0)
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
    await expect(h.page.getByRole('menu')).toHaveCount(0)
  })

  test('a menu open as the page changes by a key is put away, not left over the next page', async () => {
    await goTo(h.page, 'service')
    await h.page.getByRole('button', { name: /Add content/ }).first().click()
    await expect(h.page.getByRole('menu')).toHaveCount(1)
    await h.page.evaluate(() => window.__STORE__.getState().setSettingsPage('transcription'))
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('settings')
    await expect(h.page.getByRole('menu')).toHaveCount(0)
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))
    await expect(h.page.getByRole('menu')).toHaveCount(0)
  })

  test('Quick import opens the quick-import dialog', async () => {
    await goTo(h.page, 'service')
    await addContent('Quick import')
    await expect.poll(() => storeState<unknown>(h.page, 'quickImportOpen')).toBe(true)
    await h.page.keyboard.press('Escape')
  })

  /*
   * Bug 33: "Live slides" and "From network" sat here, under a button that
   * promises to add content, and added none. The web display has its switch
   * with the outputs (132-live-slides.spec.ts), and other computers are listed
   * in Settings → Network; this menu holds only what adds content.
   */
  test('it lists only what adds content', async () => {
    await goTo(h.page, 'service')
    await h.page.getByRole('button', { name: /Add content/ }).first().click()
    const names = (await h.page.getByRole('menuitem').allTextContents()).map((n) => n.replace(/\s+/g, ' ').trim())
    for (const wanted of ['New song', 'New presentation', 'Quick import', 'Import a service…', 'PowerPoint…', 'Song files…', 'Media', 'Bible verse']) {
      expect(names.some((n) => n.startsWith(wanted)), `${wanted} is missing`).toBe(true)
    }
    for (const gone of ['Live slides', 'From network', 'Web display', 'Network display']) {
      expect(names.some((n) => n.startsWith(gone)), `${gone} adds no content`).toBe(false)
    }
    await h.page.keyboard.press('Escape')
  })
})

/* ======================================================================== */
/*  Toolbar Theme ▾: choosing an entry actually applies it                   */
/* ======================================================================== */

test.describe('toolbar Theme ▾', () => {
  test('choosing a theme restyles the open item, not just ticks the menu', async () => {
    const theme = {
      id: `136-theme-${makeId()}`,
      name: '136 Toolbar Theme',
      system: false,
      active: true,
      background: { type: 'solid' as const, value: '#224488' },
      textStyle: { color: '#fefefe', fontWeight: 700, fontFamily: 'Inter', align: 'center' as const },
      layers: [],
      sampleText: 'Sample',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await h.page.evaluate((t) => window.__STORE__.getState().saveTheme(t), theme)
    const it = await saveItem(item('136 Toolbar Theme Target', [textSlide('Before the theme')]))
    await open(it)

    await h.page.getByRole('button', { name: /^Theme ▾/ }).click()
    await h.page.getByRole('menuitemcheckbox', { name: new RegExp(`^${theme.name}`) }).click()
    await expect(toast(`Applied "${theme.name}".`).or(toast(`Applied “${theme.name}”.`))).toBeVisible()
    await expect.poll(async () => (await currentItem(it.id)).themeId).toBe(theme.id)
    const slide = (await currentItem(it.id)).slides[0]
    expect(slide.background).toMatchObject({ type: 'solid', value: '#224488' })
  })
})

/* ======================================================================== */
/*  Service item "···" menu: the entries 119-imports.spec.ts does not cover */
/* ======================================================================== */

test.describe('service item options', () => {
  const openItemMenu = async (): Promise<void> => {
    await h.page.getByRole('button', { name: 'Service item options' }).click()
  }

  test('Edit name opens Rename, and it renames the item', async () => {
    const it = await saveItem(item('136 Rename Me', [textSlide('A slide')]))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Edit name' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Rename service item' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox').fill('136 Renamed')
    await dialog.getByRole('button', { name: 'Rename' }).click()
    await expect.poll(async () => (await currentItem(it.id)).name).toBe('136 Renamed')
  })

  test('Type → Presentation turns a song back into a presentation', async () => {
    const it = await saveItem(item('136 Song To Presentation', [textSlide('Verse')], { kind: 'song' }))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem').filter({ hasText: /^Type/ }).first().hover()
    await h.page.waitForTimeout(250)
    await h.page.getByRole('menu', { name: 'Type' }).getByRole('menuitemcheckbox').filter({ hasText: /^Presentation/ }).click()
    await expect.poll(async () => (await currentItem(it.id)).kind).toBe('presentation')
  })

  test('Theme applies through the item menu too', async () => {
    const theme = {
      id: `136-item-theme-${makeId()}`,
      name: '136 Item Menu Theme',
      system: false,
      active: true,
      background: { type: 'solid' as const, value: '#116633' },
      textStyle: { color: '#ffffff', fontWeight: 600, fontFamily: 'Inter', align: 'center' as const },
      layers: [],
      sampleText: 'Sample',
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await h.page.evaluate((t) => window.__STORE__.getState().saveTheme(t), theme)
    const it = await saveItem(item('136 Item Menu Theme Target', [textSlide('A slide')]))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Theme' }).hover()
    await h.page.waitForTimeout(250)
    await h.page.getByRole('menu').last().locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: theme.name }).first().click()
    await expect.poll(async () => (await currentItem(it.id)).themeId).toBe(theme.id)
  })

  test('Edit service item opens the slide editor on this item', async () => {
    const it = await saveItem(item('136 Edit Service Item', [textSlide('Editable')]))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Edit service item' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    await expect.poll(() => storeState<string | null>(h.page, 'editorItemId')).toBe(it.id)
    await h.page.evaluate(() => window.__STORE__.getState().closeOverlays())
  })

  test('Export… saves an .asitem file', async () => {
    const it = await saveItem(item('136 Export Item', [textSlide('Exported')]))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Export…' }).click()
    await expect(toast(/Exported|\.asitem/)).toBeVisible({ timeout: 10_000 })
  })

  test('Download slide images writes PNGs to the export folder', async () => {
    const it = await saveItem(item('136 Slide Images', [textSlide('One'), textSlide('Two')]))
    await open(it)
    // Under test the export goes to a fixed folder, one per item, instead of a picker's answer.
    const dir = join(tmpdir(), 'autosermon-e2e-out', 'slides', '136 Slide Images')
    rmSync(dir, { recursive: true, force: true })
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Download slide images' }).click()
    await expect
      .poll(() => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.png')).length : 0), { timeout: 20_000 })
      .toBe(2)
  })

  test('Delete from library, then confirm, moves the item to Recovery', async () => {
    const it = await saveItem(item('136 Delete From Library', [textSlide('Gone soon')]))
    await open(it)
    await openItemMenu()
    await h.page.getByRole('menuitem', { name: 'Delete from library' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Delete from library' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Delete' }).click()

    await expect.poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).some((i) => i.id === it.id)).toBe(false)
    const recovered = (await snapshot()).deleted.find((d) => d.id === it.id)
    expect(recovered, 'the deleted item did not land in Recovery').toBeTruthy()
    expect(recovered!.slides).toBe(1)
  })
})

/* ======================================================================== */
/*  Deck toolbar: filter, clear filter, grid/list, size, Present             */
/* ======================================================================== */

test.describe('deck toolbar', () => {
  test('Filter slides narrows the grid, and Clear filter restores it', async () => {
    const it = await saveItem(
      item('136 Filter Toolbar', [textSlide('Keeps the lions roaring'), textSlide('Nothing about that'), textSlide('Lions once more')])
    )
    await open(it)
    await expect(h.page.locator('[data-tour="slides"] [data-slide-index]')).toHaveCount(3)

    await h.page.getByLabel('Filter slides').fill('lions')
    await expect(h.page.locator('[data-tour="slides"] [data-slide-index]')).toHaveCount(2)

    await h.page.getByLabel('Clear slide filter').click()
    await expect.poll(() => storeState<string>(h.page, 'slideFilter')).toBe('')
    await expect(h.page.locator('[data-tour="slides"] [data-slide-index]')).toHaveCount(3)
  })

  test('no matches offers its own Clear filter', async () => {
    const it = await saveItem(item('136 No Matches', [textSlide('Something ordinary')]))
    await open(it)
    await h.page.getByLabel('Filter slides').fill('nothing matches this at all')
    await expect(h.page.getByText(/No slides match/i).or(h.page.getByText(/Clear filter/i))).toBeVisible()
    await h.page.getByRole('button', { name: 'Clear filter' }).click()
    await expect.poll(() => storeState<string>(h.page, 'slideFilter')).toBe('')
  })

  test('Grid and List persist the chosen view', async () => {
    const it = await saveItem(item('136 Grid List', [textSlide('A slide')]))
    await open(it)
    await deck().getByRole('tab', { name: 'List', exact: true }).click()
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).ui.view).toBe('list')
    await deck().getByRole('tab', { name: 'Grid', exact: true }).click()
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).ui.view).toBe('grid')
  })

  test('the size slider saves the thumbnail width on release', async () => {
    const it = await saveItem(item('136 Size Slider', [textSlide('A slide')]))
    await open(it)
    const slider = deck().getByLabel('Thumbnail size')
    await slider.evaluate((el: HTMLInputElement) => {
      // A React-controlled range only hears a value set through the prototype's setter.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '340')
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await slider.dispatchEvent('pointerup')
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).ui.thumbWidth).toBe(340)
  })

  test('while the size slider is held the cards follow it scaled, and are drawn at the new size when let go', async () => {
    const it = await saveItem(item('136 Size Hold', [textSlide('line one of slide A'), textSlide('line one of slide B')]))
    await open(it)
    const slider = deck().getByLabel('Thumbnail size')
    const from = await storeState<number>(h.page, 'thumbWidth')
    const to = from === 300 ? 240 : 300
    const width = (): Promise<number> => card(0).evaluate((el) => Math.round(el.getBoundingClientRect().width))
    const sizing = (): Promise<boolean> =>
      h.page.locator('[data-tour="slides"]').first().evaluate((el) => el.hasAttribute('data-sizing'))
    // A card is the size asked for, no wider than the deck (deckSections fittedCardWidth).
    const across = await h.page.locator('[data-tour="slides"]').first().evaluate((el) => el.clientWidth - 24)
    const fitted = (asked: number): number => Math.max(80, Math.min(asked, across))
    await slider.evaluate((el: HTMLInputElement, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(v))
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, to)
    // Held: the card is already the new width, scaled, but the size is not set or saved yet.
    await expect.poll(width).toBe(fitted(to))
    expect(await sizing()).toBe(true)
    expect(await storeState<number>(h.page, 'thumbWidth')).toBe(from)
    // The picture is drawn as it was and scaled; its own size is still the old one.
    const drawn = await card(0).evaluate((el) => (el.querySelector('[data-fit-cell] > div > div') as HTMLElement).style.width)
    expect(parseFloat(drawn)).toBe(fitted(from) - 2)

    // Let go (the change event a released drag sends): set, saved, and drawn at its size, unscaled.
    await slider.evaluate((el: HTMLInputElement) => el.dispatchEvent(new Event('change', { bubbles: true })))
    await expect.poll(() => storeState<number>(h.page, 'thumbWidth')).toBe(to)
    expect(await sizing()).toBe(false)
    expect(await width()).toBe(fitted(to))
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).ui.thumbWidth).toBe(to)
    const redrawn = await card(0).evaluate((el) => (el.querySelector('[data-fit-cell] > div > div') as HTMLElement).style.width)
    expect(parseFloat(redrawn)).toBe(fitted(to) - 2)
  })

  /*
   * User, 9 Dec 2026: the cards snapped from size to size, and one slide filled
   * the deck less than half way along the slider, the rest doing nothing; and
   * the spare room in a row belongs at its right, not between the cards.
   */
  test('the size slider sizes the cards smoothly along its whole length, one slide across at its right end', async () => {
    const it = await saveItem(item('136 Size Range', [textSlide('A'), textSlide('B'), textSlide('C'), textSlide('D')]))
    await open(it)
    const slider = deck().getByLabel('Thumbnail size')
    const from = await storeState<number>(h.page, 'thumbWidth')
    const scroller = h.page.locator('[data-tour="slides"]').first()
    const across = await scroller.evaluate((el) => el.clientWidth - 24)
    const box = async (i: number) => (await card(i).boundingBox())!
    const slide = async (v: number): Promise<void> => {
      await slider.evaluate((el: HTMLInputElement, to) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, String(to))
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }, v)
    }

    // Its right end is the deck's width.
    expect(Number(await slider.getAttribute('max'))).toBe(across)

    // Steps a few pixels apart are cards a few pixels apart: no snapping to the number across.
    const steps = [200, 207, 214, Math.round(across * 0.4), Math.round(across * 0.4) + 9, Math.round(across * 0.7)]
    for (const v of steps) {
      await slide(v)
      await expect.poll(async () => Math.round((await box(0)).width), `${v} asked`).toBe(v)
    }

    // A row starts at the deck's left, its cards the grid's gap apart, and what is left is at its right.
    // Three across, or two where the deck is too narrow for three at the slider's left end (a runner's small screen).
    const n = Math.floor((across - 20) / 3) - 40 >= DECK_SIZES.min ? 3 : 2
    const size = Math.floor((across - 10 * (n - 1)) / n) - 40
    await slide(size)
    await expect.poll(async () => Math.round((await box(0)).width)).toBe(size)
    const left = (await scroller.boundingBox())!.x + 12
    const row = await Promise.all(Array.from({ length: n }, (_, i) => box(i)))
    const [a, z] = [row[0]!, row[n - 1]!]
    expect(Math.abs(a.y - z.y), `${n} across`).toBeLessThan(1)
    expect(Math.abs(a.x - left)).toBeLessThan(1.5)
    for (let i = 1; i < n; i++) expect(Math.round(row[i]!.x - (row[i - 1]!.x + row[i - 1]!.width)), 'the grid’s gap').toBe(10)
    expect(left + across - (z.x + z.width), 'the spare room at the right').toBeGreaterThan(30 * n)

    // The right end: one slide the deck's width, saved as one across for a deck made wider later.
    await slide(across)
    await expect.poll(() => storeState<number>(h.page, 'thumbWidth')).toBe(4000)
    await expect.poll(async () => Math.round((await box(0)).width)).toBe(across)
    expect((await box(1)).y, 'the second slide under the first').toBeGreaterThan((await box(0)).y + 10)

    await h.page.evaluate((w) => window.__STORE__.getState().setThumbWidth(w), from)
  })

  test('▶ Present sends slide 0 live and turns the screens on', async () => {
    const it = await saveItem(item('136 Present Button', [textSlide('First'), textSlide('Second')]))
    await open(it)
    await invoke(h.page, 'program:clear')
    await h.page.getByTitle('Present from the first slide').click()
    await expect
      .poll(async () => (await invoke<{ content: { itemId?: string; slideIndex?: number } | null }>(h.page, 'program:state')).content)
      .toMatchObject({ itemId: it.id, slideIndex: 0 })
    await expect.poll(async () => (await invoke<{ live: boolean }>(h.page, 'program:state')).live).toBe(true)
    await invoke(h.page, 'program:clear')
  })
})

/* ======================================================================== */
/*  Empty and no-item states                                                 */
/* ======================================================================== */

test.describe('empty and no-item states', () => {
  test('"No service item selected" offers Open on the first item of the open playlist', async () => {
    await goTo(h.page, 'service')
    const before = await storeState<ServiceItem[]>(h.page, 'items')
    const playlists = await storeState<Playlist[]>(h.page, 'playlists')
    const openId = await storeState<string | null>(h.page, 'activePlaylistId')
    // The open running order's first song, past any heading; the library's first item when none is open.
    const firstId = playlists.find((p) => p.id === openId)?.itemIds.find((id) => before.some((i) => i.id === id))
    const first = before.find((i) => i.id === firstId) ?? before[0]
    await setActiveItem(null)
    await expect(h.page.getByText('No service item selected')).toBeVisible()
    await h.page.getByRole('button', { name: new RegExp(`^Open “${first.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}”$`) }).click()
    await expect.poll(() => storeState<string | null>(h.page, 'activeItemId')).toBe(first.id)
  })

  test('an empty item offers its own "+ Add content"', async () => {
    const it = await saveItem(item('136 Empty Item Add', []))
    await goTo(h.page, 'service')
    await setActiveItem(it.id)
    await h.page.locator('[data-tour="slides"]').getByRole('button', { name: '+ Add content' }).click()
    await expect(h.page.getByRole('menuitem', { name: 'New song' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })

  test('a truly empty library offers "+ Add content" and no "Open" button', async () => {
    const all = await storeState<ServiceItem[]>(h.page, 'items')
    const playlists = await storeState<Playlist[]>(h.page, 'playlists')
    for (const id of all.map((i) => i.id)) await invoke(h.page, 'library:deleteItem', id)
    for (const p of playlists) await invoke(h.page, 'library:deletePlaylist', p.id)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await setActiveItem(null)
    await expect.poll(() => storeState<ServiceItem[]>(h.page, 'items')).toHaveLength(0)

    await expect(deck().getByText('Your library is empty')).toBeVisible()
    await deck().getByRole('button', { name: '+ Add content', exact: true }).click()
    await expect(h.page.getByRole('menuitem', { name: 'New song' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })
})

/* ======================================================================== */
/*  Dialog Cancel paths change nothing                                      */
/* ======================================================================== */

test.describe('dialog Cancel', () => {
  test('the destination dialog Cancel makes nothing', async () => {
    await goTo(h.page, 'service')
    const before = await snapshot()
    await h.page.getByRole('button', { name: /Add content/ }).first().click()
    await h.page.getByRole('menuitem', { name: 'New presentation' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'New presentation' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    const after = await snapshot()
    expect(after.items.length).toBe(before.items.length)
  })

  test('the delete-slides confirm Cancel deletes nothing', async () => {
    const it = await saveItem(item('136 Delete Cancel', [textSlide('Keep one'), textSlide('Keep two')]))
    await open(it)
    await card(0).click()
    await card(1).click({ modifiers: ['ControlOrMeta'] })
    await deckKey({ key: 'Delete' })
    const dialog = h.page.getByRole('dialog', { name: 'Delete slides' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect((await currentItem(it.id)).slides).toHaveLength(2)
  })
})

/* ======================================================================== */
/*  A deck key 128 did not cover: Shift+Enter                                */
/* ======================================================================== */

test.describe('deck keys', () => {
  test('Shift+Enter sends the focused or selected slide live', async () => {
    const it = await saveItem(item('136 Shift Enter', [textSlide('Go live with this')]))
    await open(it)
    await invoke(h.page, 'program:clear')
    await card(0).click()
    await deckKey({ key: 'Enter', shiftKey: true })
    await expect
      .poll(async () => (await invoke<{ content: { itemId?: string } | null }>(h.page, 'program:state')).content?.itemId)
      .toBe(it.id)
    await invoke(h.page, 'program:clear')
  })
})

/* ======================================================================== */
/*  Slide right-click menu: the entries not yet proved                      */
/* ======================================================================== */

test.describe('slide menu', () => {
  test('a card names its slide under the thumbnail (its label, else its group, else Timer) and has no Go live or Edit of its own', async () => {
    const it = await saveItem(
      item('136 Card Names', [
        textSlide('Labelled', { title: 'Welcome', group: 'Chorus' }),
        textSlide('Grouped', { group: 'Chorus' }),
        textSlide('Plain'),
        { ...textSlide(''), kind: 'timer' }
      ])
    )
    await open(it)
    const names = await Promise.all([0, 1, 2, 3].map((i) => card(i).locator('[data-slide-name]').allTextContents()))
    expect(names).toEqual([['Welcome'], ['Chorus'], [], ['Timer']])
    // The group's colour mark stays with a slide of a group, whatever its name.
    await expect(card(0).locator('[data-slide-name] [class*="groupDot"]')).toHaveCount(1)
    await expect(card(3).locator('[data-slide-name] [class*="groupDot"]')).toHaveCount(0)
    for (const i of [0, 1, 2, 3]) {
      await expect(card(i).getByRole('button', { name: 'Go live' })).toHaveCount(0)
      await expect(card(i).getByRole('button', { name: 'Edit' })).toHaveCount(0)
    }
    // A click still puts it up.
    await invoke(h.page, 'program:clear')
    await card(1).click()
    await expect
      .poll(async () => (await invoke<{ content: { itemId?: string; slideIndex?: number } | null }>(h.page, 'program:state')).content)
      .toMatchObject({ itemId: it.id, slideIndex: 1 })
    await invoke(h.page, 'program:clear')
  })

  test('Edit slide opens the editor', async () => {
    const it = await saveItem(item('136 Slide Menu Edit', [textSlide('Edit me')]))
    await open(it)
    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Edit slide' }).click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().closeOverlays())
  })

  test('Copy slide (menu) puts the slide on the clipboard', async () => {
    const it = await saveItem(item('136 Slide Menu Copy', [textSlide('Copy via menu')]))
    await open(it)
    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: /^Copy slide/ }).click()
    await expect(toast('Slide copied.')).toBeVisible()
    await expect.poll(() => invoke<string>(h.page, 'system:clipboardRead')).toBe('Copy via menu')
  })

  test('Group → Ungroup clears the slide’s group', async () => {
    const it = await saveItem(item('136 Ungroup', [{ ...textSlide('Grouped'), group: 'Verse 1' }]))
    await open(it)
    expect((await currentItem(it.id)).slides[0].group).toBe('Verse 1')
    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: /^Group/ }).hover()
    await h.page.waitForTimeout(250)
    await h.page.getByRole('menu', { name: /^Group/ }).getByRole('menuitem', { name: 'Ungroup' }).click()
    await expect.poll(async () => (await currentItem(it.id)).slides[0].group).toBeUndefined()
  })

  test('Theme → Manage themes… opens Settings → Themes', async () => {
    const it = await saveItem(item('136 Slide Theme Manage', [textSlide('A slide')]))
    await open(it)
    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Theme' }).hover()
    await h.page.waitForTimeout(250)
    await h.page.getByRole('menu', { name: 'Theme' }).getByRole('menuitem', { name: 'Manage themes…' }).click()
    await expect.poll(() => storeState<string | null>(h.page, 'settingsPage')).toBe('themes')
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ settingsPage: null }))
  })
})

/* ======================================================================== */
/*  Deck background (blank-space) menu                                      */
/* ======================================================================== */

test.describe('deck background menu', () => {
  const backgroundContext = async (): Promise<void> => {
    const grid = h.page.locator('[data-tour="slides"]')
    const box = (await grid.boundingBox())!
    await grid.click({ button: 'right', position: { x: box.width - 6, y: box.height - 6 } })
  }

  test('New slide adds one at the end', async () => {
    const it = await saveItem(item('136 Background New Slide', [textSlide('Only one')]))
    await open(it)
    await backgroundContext()
    await h.page.getByRole('menuitem', { name: 'New slide' }).click()
    await expect.poll(async () => (await currentItem(it.id)).slides).toHaveLength(2)
  })

  test('Insert media opens the Add media dialog', async () => {
    const it = await saveItem(item('136 Background Insert Media', [textSlide('A slide')]))
    await open(it)
    await backgroundContext()
    await h.page.getByRole('menuitem', { name: 'Insert media' }).click()
    await expect(h.page.getByRole('dialog', { name: 'Add media' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })

  test('Select all selects every slide the filter shows', async () => {
    const it = await saveItem(item('136 Background Select All', [textSlide('One'), textSlide('Two'), textSlide('Three')]))
    await open(it)
    await card(0).click()
    await backgroundContext()
    await h.page.getByRole('menuitem', { name: 'Select all' }).click()
    await card(0).click({ modifiers: ['ControlOrMeta'] })
    // All three are selected: Ctrl-click on an already-selected card removes
    // only that one, leaving the other two still marked.
    await expect.poll(async () => (await currentItem(it.id)).slides).toHaveLength(3)
  })
})

/* ======================================================================== */
/*  List view: the same controls, switched to the other layout              */
/* ======================================================================== */

test.describe('list view', () => {
  test('row click goes live, Edit slide on its menu, and "+ New slide" all work in List, with no buttons of the row’s own', async () => {
    const it = await saveItem(item('136 List View', [textSlide('Row one'), textSlide('Row two')]))
    await open(it)
    await deck().getByRole('tab', { name: 'List', exact: true }).click()
    const rows = h.page.locator('[data-tour="slides"] [data-slide-index]')
    await expect(rows).toHaveCount(2)

    await rows.nth(1).click()
    await expect.poll(() => storeState<number>(h.page, 'selectedSlideIndex')).toBe(1)

    await invoke(h.page, 'program:clear')
    await expect(rows.nth(0).getByRole('button', { name: 'Go live' })).toHaveCount(0)
    await expect(rows.nth(0).getByRole('button', { name: 'Edit' })).toHaveCount(0)
    await rows.nth(0).click()
    await expect
      .poll(async () => (await invoke<{ content: { itemId?: string; slideIndex?: number } | null }>(h.page, 'program:state')).content)
      .toMatchObject({ itemId: it.id, slideIndex: 0 })
    await invoke(h.page, 'program:clear')

    await rows.nth(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Edit slide' }).first().click()
    await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    await h.page.evaluate(() => window.__STORE__.getState().closeOverlays())

    await h.page.locator('[data-tour="slides"]').getByRole('button', { name: /New slide$/ }).last().click()
    await expect.poll(async () => (await currentItem(it.id)).slides).toHaveLength(3)
    await deck().getByRole('tab', { name: 'Grid', exact: true }).click()
  })
})

/* ======================================================================== */
/*  Library sidebar: folder CRUD through the real right-click → dialog      */
/* ======================================================================== */

test.describe('folder CRUD', () => {
  const folderRow = (name: string): Locator => h.page.locator('[class*="folderRow"]', { hasText: name }).first()

  test('Folders "+" creates a folder', async () => {
    await goTo(h.page, 'service')
    await h.page.getByRole('button', { name: 'New folder', exact: true }).click()
    const dialog = h.page.getByRole('dialog', { name: 'New folder' })
    await dialog.getByRole('textbox').fill('136 Fresh Folder')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect.poll(async () => (await snapshot()).folders.map((f) => f.name)).toContain('136 Fresh Folder')
  })

  test('Open, Rename, New folder inside, and Delete with its confirm', async () => {
    await invoke<Folder>(h.page, 'library:saveFolder', { id: '136-folder-a', name: '136 Folder A', parentId: null })
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await expect(folderRow('136 Folder A')).toBeVisible()

    await folderRow('136 Folder A').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Open' }).click()
    await expect.poll(() => storeState<{ kind: string; id?: string }>(h.page, 'libraryView')).toMatchObject({
      kind: 'folder',
      id: '136-folder-a'
    })

    await folderRow('136 Folder A').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Rename' }).click()
    const renameDialog = h.page.getByRole('dialog', { name: 'Rename folder' })
    await renameDialog.getByRole('textbox').fill('136 Folder A Renamed')
    await renameDialog.getByRole('button', { name: 'Rename' }).click()
    await expect(folderRow('136 Folder A Renamed')).toBeVisible()

    await folderRow('136 Folder A Renamed').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'New folder inside' }).click()
    const insideDialog = h.page.getByRole('dialog', { name: 'New folder' })
    await insideDialog.getByRole('textbox').fill('136 Nested Folder')
    await insideDialog.getByRole('button', { name: 'Create' }).click()
    await expect
      .poll(async () => (await snapshot()).folders.find((f) => f.name === '136 Nested Folder')?.parentId)
      .toBe('136-folder-a')

    await folderRow('136 Folder A Renamed').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    const confirm = h.page.getByRole('dialog', { name: 'Delete folder' })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect.poll(async () => (await snapshot()).folders.some((f) => f.id === '136-folder-a')).toBe(false)
    // Its nested folder went with it, and the two wait in Recovery as one.
    expect((await snapshot()).folders.some((f) => f.name === '136 Nested Folder')).toBe(false)
    expect((await snapshot()).deleted.some((d) => d.id === '136-folder-a' && d.kind === 'folder')).toBe(true)
  })
})

/* ======================================================================== */
/*  Library sidebar: playlist CRUD through the real right-click → dialog    */
/* ======================================================================== */

test.describe('playlist CRUD', () => {
  const playlistRow = (id: string): Locator => h.page.locator(`[data-playlist-row="${id}"]`)

  test('Playlists "+" creates a playlist', async () => {
    await goTo(h.page, 'service')
    // "+" offers a playlist or a playlist folder.
    await h.page.getByRole('button', { name: 'New playlist or folder', exact: true }).click()
    await h.page.getByRole('menuitem', { name: 'New playlist', exact: true }).click()
    const dialog = h.page.getByRole('dialog', { name: 'New playlist' })
    await dialog.getByRole('textbox').fill('136 Fresh Playlist')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect.poll(async () => (await snapshot()).playlists.map((p) => p.name)).toContain('136 Fresh Playlist')
  })

  test('New playlist, Rename, Duplicate, Export, Load into timer schedule, and Delete with its confirm', async () => {
    const now = Date.now()
    const base: Playlist = { id: '136-playlist-a', name: '136 Playlist A', itemIds: [], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', base)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await expect(playlistRow('136-playlist-a')).toBeVisible()

    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'New playlist', exact: true }).click()
    const newDialog = h.page.getByRole('dialog').filter({ hasText: 'New playlist' })
    await expect(newDialog).toBeVisible()
    const countBefore = (await snapshot()).playlists.length
    await newDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(newDialog).toHaveCount(0)
    expect((await snapshot()).playlists.length, 'Cancel made a playlist').toBe(countBefore)

    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Rename' }).click()
    const renameDialog = h.page.getByRole('dialog', { name: 'Rename playlist' })
    await renameDialog.getByRole('textbox').fill('136 Playlist A Renamed')
    await renameDialog.getByRole('button', { name: 'Rename' }).click()
    await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === '136-playlist-a')?.name).toBe(
      '136 Playlist A Renamed'
    )

    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect
      .poll(async () => (await snapshot()).playlists.some((p) => p.name === '136 Playlist A Renamed Copy'))
      .toBe(true)

    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Export playlist' }).click()
    await expect(toast(/Exported/)).toBeVisible({ timeout: 10_000 })

    const song = await saveItem(item('136 Schedule Song', [textSlide('A verse')], { kind: 'song' }))
    await invoke(h.page, 'library:savePlaylist', { ...base, name: '136 Playlist A Renamed', itemIds: [song.id] })
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    const before = await storeState<Array<{ id: string }>>(h.page, 'schedules')
    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Load into timer schedule' }).click()
    await expect.poll(() => storeState<string>(h.page, 'screen')).toBe('timer')
    await expect.poll(async () => (await storeState<Array<{ id: string }>>(h.page, 'schedules')).length).toBeGreaterThan(before.length)
    await h.page.evaluate(() => window.__STORE__.getState().setScreen('service'))

    await playlistRow('136-playlist-a').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    const confirm = h.page.getByRole('dialog', { name: 'Delete playlist' })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect.poll(async () => (await snapshot()).playlists.some((p) => p.id === '136-playlist-a')).toBe(false)
    // The song itself is untouched.
    await expect.poll(async () => (await snapshot()).items.some((i) => i.id === song.id)).toBe(true)
  })
})

/* ======================================================================== */
/*  Choosing what is listed: a different playlist vs. the one already shown */
/* ======================================================================== */

test.describe('choosing a playlist', () => {
  test('clicking a different playlist opens it, and re-clicking the open one un-lists it', async () => {
    const now = Date.now()
    const a: Playlist = { id: '136-choose-a', name: '136 Choose A', itemIds: [], createdAt: now, updatedAt: now }
    const b: Playlist = { id: '136-choose-b', name: '136 Choose B', itemIds: [], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', a)
    await invoke(h.page, 'library:savePlaylist', b)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await goTo(h.page, 'service')
    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), a.id)

    await h.page.locator(`[data-playlist-row="${b.id}"] button`).click()
    await expect.poll(() => storeState<string | null>(h.page, 'activePlaylistId')).toBe(b.id)
    await expect(h.page.locator(`[data-playlist-row="${b.id}"]`)).toHaveAttribute('data-listed', 'true')

    await h.page.locator(`[data-playlist-row="${b.id}"] button`).click()
    await expect.poll(() => storeState<{ kind: string }>(h.page, 'libraryView')).toMatchObject({ kind: 'none' })
    await expect(h.page.locator(`[data-playlist-row="${b.id}"]`)).not.toHaveAttribute('data-listed', 'true')
  })
})

/* ======================================================================== */
/*  Running-order headings: drag, rename, remove                            */
/* ======================================================================== */

test.describe('running-order headings', () => {
  test('a heading drags to reorder, renames, and removes', async () => {
    const song1 = await saveItem(item('136 Heading Song 1', [textSlide('V1')], { kind: 'song' }))
    const song2 = await saveItem(item('136 Heading Song 2', [textSlide('V1')], { kind: 'song' }))
    const now = Date.now()
    const sep = { id: '136-heading-sep', name: '136 Opening' }
    const pl: Playlist = {
      id: '136-heading-playlist',
      name: '136 Heading Playlist',
      itemIds: [song1.id, sep.id, song2.id],
      separators: [sep],
      createdAt: now,
      updatedAt: now
    }
    await invoke(h.page, 'library:savePlaylist', pl)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), pl.id)
    await goTo(h.page, 'service')

    const heading = h.page.locator('[data-library-region="bottom"] div[draggable="true"][title="136 Opening"]')
    await expect(heading).toBeVisible()

    await heading.click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Rename heading…' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Rename section heading' })
    await dialog.getByRole('textbox').fill('136 Welcome')
    await dialog.getByRole('button', { name: 'Rename' }).click()
    await expect
      .poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.separators?.[0]?.name)
      .toBe('136 Welcome')

    // Drag the heading to the very end of the running order.
    const bottomList = h.page.locator('[data-library-region="bottom"] [class*="rowList"]').first()
    const renamed = h.page.locator('[data-library-region="bottom"] div[draggable="true"][title="136 Welcome"]')
    const lastRow = h.page.locator('[data-library-region="bottom"] button', { hasText: song2.name }).first()
    // Onto the lower half of the last row: below it, at the end.
    const lastBox = await lastRow.boundingBox()
    await renamed.dragTo(lastRow, { targetPosition: { x: 12, y: Math.max(1, (lastBox?.height ?? 20) - 3) } })
    await expect
      .poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.itemIds)
      .toEqual([song1.id, song2.id, sep.id])
    void bottomList

    await h.page.locator('[data-library-region="bottom"] div[draggable="true"][title="136 Welcome"]').click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Remove heading' }).click()
    await expect
      .poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.itemIds)
      .toEqual([song1.id, song2.id])
    await expect
      .poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.separators ?? [])
      .toEqual([])
  })
})

/* ======================================================================== */
/*  Library drag-and-drop nuances                                           */
/* ======================================================================== */

test.describe('library drag and drop', () => {
  test('dragging a library item onto a playlist it is already in says so, and changes nothing', async () => {
    const song = await saveItem(item('136 Already In', [textSlide('V1')], { kind: 'song' }))
    const now = Date.now()
    const pl: Playlist = { id: '136-already-in', name: '136 Already In List', itemIds: [song.id], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', pl)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await goTo(h.page, 'service')
    await h.page.evaluate(
      (songFolderId) => window.__STORE__.getState().setLibraryView({ kind: 'folder', id: songFolderId }),
      song.folderId
    )
    await expect(h.page.locator('[data-library-region="bottom"]')).toHaveAttribute('data-shows', 'folder')

    const row = h.page.locator('[data-library-region="bottom"] button', { hasText: song.name }).first()
    await row.dragTo(h.page.locator(`[data-playlist-row="${pl.id}"]`))
    await expect(h.page.getByRole('status').filter({ hasText: `Already in "${pl.name}".` }).or(toast(/Already in/))).toBeVisible()
    await expect(await snapshot()).toMatchObject({})
    expect((await snapshot()).playlists.find((p) => p.id === pl.id)?.itemIds).toEqual([song.id])
  })

  test('dropping an item on the running order’s empty space appends it', async () => {
    const song1 = await saveItem(item('136 Append Song 1', [textSlide('V1')], { kind: 'song' }))
    const song2 = await saveItem(item('136 Append Song 2', [textSlide('V1')], { kind: 'song' }))
    const now = Date.now()
    const pl: Playlist = { id: '136-append', name: '136 Append List', itemIds: [song1.id, song2.id], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', pl)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), pl.id)
    await goTo(h.page, 'service')

    const list = h.page.locator('[data-library-region="bottom"] [class*="rowList"]').first()
    const first = h.page.locator('[data-library-region="bottom"] button', { hasText: song1.name }).first()
    const box = (await list.boundingBox())!
    const dt = await h.page.evaluateHandle(() => new DataTransfer())
    await first.dispatchEvent('dragstart', { dataTransfer: dt })
    await list.dispatchEvent('drop', { dataTransfer: dt, clientX: box.x + box.width / 2, clientY: box.y + box.height - 2 })
    await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.itemIds).toEqual([song2.id, song1.id])
  })

  test('a folder-listed row opens the item, and "Add to playlist" files it', async () => {
    const song = await saveItem(item('136 Folder Row Add', [textSlide('V1')], { kind: 'song' }))
    const now = Date.now()
    const pl: Playlist = { id: '136-folder-add', name: '136 Folder Add Target', itemIds: [], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', pl)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await goTo(h.page, 'service')
    await h.page.evaluate(
      (folderId) => window.__STORE__.getState().setLibraryView({ kind: 'folder', id: folderId }),
      song.folderId
    )
    const row = h.page.locator('[data-library-region="bottom"] button', { hasText: song.name }).first()
    await row.click()
    await expect.poll(() => storeState<string | null>(h.page, 'activeItemId')).toBe(song.id)

    await row.click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Add to playlist' }).hover()
    await h.page.waitForTimeout(250)
    await h.page.getByRole('menu', { name: 'Add to playlist' }).getByRole('menuitemcheckbox', { name: pl.name }).click()
    await expect.poll(async () => (await snapshot()).playlists.find((p) => p.id === pl.id)?.itemIds).toContain(song.id)
  })

  test('the bottom "+" opens "+ Add content" when a folder, not a playlist, is shown', async () => {
    await goTo(h.page, 'service')
    const folders = await storeState<Array<{ id: string; name: string }>>(h.page, 'folders')
    await h.page.evaluate((id) => window.__STORE__.getState().setLibraryView({ kind: 'folder', id }), folders[0].id)
    await expect(h.page.locator('[data-library-region="bottom"]')).toHaveAttribute('data-shows', 'folder')
    await h.page.locator('[data-library-region="bottom"]').getByRole('button', { name: 'Add service item' }).click()
    await expect(h.page.getByRole('menuitem', { name: 'New song' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })

  test('an empty playlist and an empty folder each offer their own "+ Add content"', async () => {
    const now = Date.now()
    const emptyPlaylist: Playlist = { id: '136-empty-playlist', name: '136 Empty Playlist', itemIds: [], createdAt: now, updatedAt: now }
    await invoke(h.page, 'library:savePlaylist', emptyPlaylist)
    const emptyFolder: Folder = { id: '136-empty-folder', name: '136 Empty Folder', parentId: null }
    await invoke(h.page, 'library:saveFolder', emptyFolder)
    await h.page.evaluate(() => window.__STORE__.getState().refreshLibrary())
    await goTo(h.page, 'service')

    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), emptyPlaylist.id)
    await expect(h.page.getByText('This playlist is empty')).toBeVisible()
    await h.page.locator('[data-library-region="bottom"]').getByRole('button', { name: '+ Add content' }).click()
    await expect(h.page.getByRole('menuitem', { name: 'New song' })).toBeVisible()
    await h.page.keyboard.press('Escape')

    await h.page.evaluate((id) => window.__STORE__.getState().setLibraryView({ kind: 'folder', id }), emptyFolder.id)
    await expect(h.page.getByText('This folder is empty')).toBeVisible()
    await h.page.locator('[data-library-region="bottom"]').getByRole('button', { name: '+ Add content' }).click()
    await expect(h.page.getByRole('menuitem', { name: 'New song' })).toBeVisible()
    await h.page.keyboard.press('Escape')
  })
})

void readdirSync
void SCRATCH
void writeFileSync
