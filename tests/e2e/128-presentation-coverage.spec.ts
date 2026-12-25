/**
 * Turning U/TS controls into TE on the Presentation screen: the audit's
 * "where to add tests first" items 6 (slide deck: the Delete/Mod+A/C/D keys
 * and drag reorder) and 8 (media dock: Add media, the shelf menu and Move
 * to) — each driven the way an operator would, then checked against the
 * store, an IPC getter, or the media library's own state.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { Folder, MediaAsset, ServiceItem, Slide } from '../../src/shared/types'

let h: Harness
const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-e2e-128-'))
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
let pngTag = 0
function pngFile(name: string): string {
  const file = join(SCRATCH, name)
  pngTag += 1
  writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(pngTag, pngTag)]))
  return file
}

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 })

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

/* ------------------------------------------------------------- helpers */

const item = (name: string, slides: Slide[]): ServiceItem => ({
  id: makeId(),
  kind: 'presentation',
  name,
  color: '#8b9cf5',
  slides,
  arrangement: null,
  folderId: null,
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})
const saveItem = (it: ServiceItem): Promise<ServiceItem> => invoke<ServiceItem>(h.page, 'library:saveItem', it)
const setActiveItem = (id: string): Promise<void> =>
  h.page.evaluate((x) => window.__STORE__.getState().setActiveItem(x), id)
const card = (index: number): Locator => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()
const deckKey = (init: Record<string, unknown>): Promise<void> =>
  h.page.locator('[data-tour="slides"]').first().dispatchEvent('keydown', { bubbles: true, cancelable: true, ...init })
const currentSlides = async (id: string): Promise<Slide[]> =>
  (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === id)!.slides

async function open(target: ServiceItem): Promise<void> {
  await goTo(h.page, 'service')
  await h.page.evaluate(() => window.__STORE__.getState().setSlideFilter(''))
  await setActiveItem(target.id)
  await expect(card(target.slides.length - 1)).toBeVisible({ timeout: 8000 })
}

/* ======================================================================== */
/*  6. The slide deck: Mod+C, Mod+D, Delete and drag reorder                 */
/* ======================================================================== */

test.describe('deck keys', () => {
  test('Mod+C copies the selected slides to the in-app and OS clipboards', async () => {
    const it = await saveItem(item('128 Copy Key', [textSlide('Copy me'), textSlide('Not this one')]))
    await open(it)
    await card(0).click()

    await deckKey({ key: 'c', ctrlKey: true })
    await expect(h.page.getByRole('status').filter({ hasText: 'Slide copied.' })).toBeVisible()
    await expect
      .poll(() => invoke<string>(h.page, 'system:clipboardRead'))
      .toBe('Copy me')
  })

  test('Mod+D duplicates the selected slides, placed after the selection', async () => {
    const it = await saveItem(item('128 Duplicate Key', [textSlide('Only slide')]))
    await open(it)
    await card(0).click()

    await deckKey({ key: 'd', ctrlKey: true })
    await expect.poll(async () => (await currentSlides(it.id)).length).toBe(2)
    const slides = await currentSlides(it.id)
    expect(slides[0].id).not.toBe(slides[1].id)
  })

  test('Delete asks first for a multi-slide selection, then removes exactly those slides', async () => {
    const it = await saveItem(
      item('128 Delete Key Multi', [textSlide('Keep'), textSlide('Gone one'), textSlide('Gone two')])
    )
    await open(it)
    await card(1).click()
    await card(2).click({ modifiers: ['ControlOrMeta'] })

    await deckKey({ key: 'Delete' })
    const dialog = h.page.getByRole('dialog', { name: 'Delete 2 slides?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Delete' }).click()

    await expect.poll(async () => (await currentSlides(it.id)).map((s) => s.title ?? '')).toHaveLength(1)
    const remaining = (await currentSlides(it.id))[0]
    expect(remaining.layers.some((l) => l.kind === 'text' && l.text === 'Keep')).toBe(true)
  })

  test('a card can be dragged to reorder the deck', async () => {
    const it = await saveItem(item('128 Drag Reorder', [textSlide('First'), textSlide('Second'), textSlide('Third')]))
    await open(it)

    const dt = await h.page.evaluateHandle(() => new DataTransfer())
    await card(0).dispatchEvent('dragstart', { dataTransfer: dt })
    const box = (await card(2).boundingBox())!
    await card(2).dispatchEvent('dragover', { dataTransfer: dt, clientX: box.x + box.width - 2, clientY: box.y + box.height / 2 })
    await card(2).dispatchEvent('drop', { dataTransfer: dt })

    await expect
      .poll(async () => (await currentSlides(it.id)).map((s) => s.layers.find((l) => l.kind === 'text')?.text))
      .toEqual(['Second', 'Third', 'First'])
  })

  test('a filtered deck refuses to start a drag, so a reorder cannot happen by accident', async () => {
    const it = await saveItem(item('128 Drag While Filtered', [textSlide('Alpha one'), textSlide('Beta two')]))
    await open(it)
    await h.page.getByLabel('Filter slides').fill('alpha')
    await expect(card(0)).toBeVisible()

    const dt = await h.page.evaluateHandle(() => new DataTransfer())
    const before = await card(0).getAttribute('draggable')
    expect(before, 'a filtered card still offers to drag').toBe('false')
    await card(0).dispatchEvent('dragstart', { dataTransfer: dt })
    await h.page.getByLabel('Filter slides').fill('')
    await expect.poll(async () => (await currentSlides(it.id)).map((s) => s.layers.find((l) => l.kind === 'text')?.text)).toEqual([
      'Alpha one',
      'Beta two'
    ])
  })
})

/* ======================================================================== */
/*  8. Media dock: Add media, the shelf menu, and Move to                    */
/* ======================================================================== */

test.describe('media dock', () => {
  test('"Add media" imports the file chosen into the shelf that is open', async () => {
    await goTo(h.page, 'service')
    const shelf: Folder = { id: '128-add-shelf', name: '128 Add Media Shelf', parentId: null }
    await invoke(h.page, 'media:saveFolder', shelf)
    await h.page.locator(`[data-shelf-id="${shelf.id}"]`).click()
    await expect(h.page.locator('[data-bin-crumbs]')).toContainText(shelf.name)

    const path = pngFile('128-add-media.png')
    await h.app.evaluate((_, p) => {
      process.env.AUTOSERMON_E2E_OPEN_PATHS = p
    }, JSON.stringify([path]))
    try {
      await h.page.getByRole('button', { name: 'Add media', exact: true }).click()
      await expect(h.page.getByRole('status').filter({ hasText: 'Added 1 file.' })).toBeVisible()
      await expect
        .poll(async () => (await storeState<MediaAsset[]>(h.page, 'media')).filter((a) => a.folderId === shelf.id).length)
        .toBe(1)
    } finally {
      await h.app.evaluate(() => {
        delete process.env.AUTOSERMON_E2E_OPEN_PATHS
      })
    }
  })

  test('the shelf menu opens, renames and deletes a shelf', async () => {
    await goTo(h.page, 'service')
    const shelf: Folder = { id: '128-menu-shelf', name: '128 Menu Shelf', parentId: null }
    await invoke(h.page, 'media:saveFolder', shelf)
    const row = h.page.locator(`[data-shelf-id="${shelf.id}"]`)

    await row.click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Open' }).click()
    await expect(h.page.locator('[data-bin-crumbs]')).toContainText(shelf.name)

    await row.click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Rename' }).click()
    const dialog = h.page.getByRole('dialog', { name: 'Rename shelf' })
    await dialog.getByRole('textbox').fill('128 Menu Shelf Renamed')
    await dialog.getByRole('button', { name: 'Rename' }).click()
    await expect(h.page.locator(`[data-shelf-id="${shelf.id}"]`)).toContainText('128 Menu Shelf Renamed')

    await h.page.locator(`[data-shelf-id="${shelf.id}"]`).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
    await h.page.getByRole('dialog', { name: /^Delete shelf “.+”\?$/ }).getByRole('button', { name: 'Delete' }).click()
    await expect(h.page.locator(`[data-shelf-id="${shelf.id}"]`)).toHaveCount(0)
  })

  test('a tile’s "Move to" files it onto the shelf chosen', async () => {
    await goTo(h.page, 'service')
    const shelf: Folder = { id: '128-move-target', name: '128 Move Target', parentId: null }
    await invoke(h.page, 'media:saveFolder', shelf)
    const asset = (await invoke<MediaAsset[]>(h.page, 'media:import', [pngFile('128-move-to.png')]))[0]
    await h.page.locator('[data-bin-sidebar] button:has-text("All media")').click()

    await h.page.locator(`button[data-asset-id="${asset.id}"]`).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Move to' }).hover()
    // A submenu row is rendered as a plain "menuitem", not "menuitemcheckbox"
    // (the top-level menu's own rows are the ones told apart that way).
    await h.page.getByRole('menu', { name: 'Move to' }).getByRole('menuitemcheckbox', { name: shelf.name }).click()

    await expect
      .poll(async () => (await storeState<MediaAsset[]>(h.page, 'media')).find((a) => a.id === asset.id)?.folderId)
      .toBe(shelf.id)
  })
})
