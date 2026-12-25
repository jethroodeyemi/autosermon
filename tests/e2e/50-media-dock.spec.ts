/**
 * The media library, docked under the deck.
 *
 * Media used to live behind a modal, which covered the very thing an operator
 * is choosing a background for. These drive the dock as an operator would:
 * file media onto a shelf, reorder it, and turn a file into a slide — and
 * check the parts that have to survive a restart actually do.
 */
import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, libraryReady, storeState, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Folder, MediaAsset, ProgramState, ServiceItem } from '../../src/shared/types'

let h: Harness
let assets: MediaAsset[] = []

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

/** A one-pixel PNG, so the import is real without carrying a fixture around. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

test.beforeAll(async () => {
  h = await launch()

  /*
   * Distinct bytes per file. The importer hashes content and hands back the
   * asset it already has for a duplicate, so three copies of one PNG would
   * import as one file and every count below would be wrong.
   */
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-media-'))
  const paths = ['50-alpha.png', '50-beta.png', '50-gamma.png'].map((name, i) => {
    const file = join(dir, name)
    writeFileSync(file, Buffer.concat([PNG, Buffer.alloc(i + 1, i + 1)]))
    return file
  })
  assets = await invoke<MediaAsset[]>(h.page, 'media:import', paths)
  expect(new Set(assets.map((a) => a.id)).size, 'the fixture media did not import as three files').toBe(3)

  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})

test.afterAll(async () => {
  await h?.close()
})

/** The delete question's button for the file itself, by what the computer calls its bin. */
const TO_BIN = /^Move to (Recycle Bin|Trash)$/
const dock = () => h.page.locator('[data-media-dock]')
const cells = () => dock().locator('button[data-asset-id]')
/** A card of the open item in the deck: only its cards carry data-slide-index. */
const openCard = (index: number) => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()

/** The dock's shelf order, read from the store rather than the DOM. */
const shelfOrder = async (): Promise<string[]> => {
  const media = await storeState<MediaAsset[]>(h.page, 'media')
  return media.filter((a) => (a.folderId ?? null) === null).map((a) => a.name)
}

test('the dock is on screen under the deck, with the media already in it', async () => {
  await expect(dock(), 'the media dock is not on the Presentation screen').toBeVisible()
  await expect(cells(), 'the dock is not showing the imported media').toHaveCount(3)
  // In the sidebar, and in the header saying that is where the grid is.
  await expect(dock().locator('[data-bin-sidebar] button:has-text("All media")')).toBeVisible()
  await expect(dock().locator('[data-bin-crumbs]')).toHaveText('All media')
})

test('the old footer hints are gone and Edit slide is in the top bar', async () => {
  await expect(
    h.page.locator('text=Click a slide to go live'),
    'the footer hint text is still taking the space the dock now uses'
  ).toHaveCount(0)
  await expect(h.page.locator('button:has-text("Open slide editor")')).toHaveCount(0)

  const edit = h.page.locator('button:has-text("Edit slide")')
  await expect(edit, 'Edit slide is not in the top bar').toBeVisible()

  await edit.click()
  await expect
    .poll(async () => storeState<boolean>(h.page, 'editorOpen'), { timeout: 6000 })
    .toBe(true)
  await h.page.keyboard.press('Escape')
  await expect.poll(async () => storeState<boolean>(h.page, 'editorOpen'), { timeout: 6000 }).toBe(false)
})

test('the dock can be dragged upward for more room, and the height is remembered', async () => {
  const before = (await dock().boundingBox())!.height
  const handle = h.page.locator('[data-panel-group="serviceStage"] [role="separator"]').first()
  await expect(handle, 'the stage has no drag handle between the deck and the dock').toBeVisible()

  const box = (await handle.boundingBox())!
  await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await h.page.mouse.down()
  await h.page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 12 })
  await h.page.mouse.up()
  await h.page.waitForTimeout(400)

  const after = (await dock().boundingBox())!.height
  expect(after, 'dragging the handle upward did not grow the dock').toBeGreaterThan(before + 60)

  // Remembered across a reload, or the operator sets it every Sunday.
  await h.page.reload()
  await h.page.waitForSelector('header', { timeout: 20_000 })
  await libraryReady(h.page)
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(600)
  const restored = (await dock().boundingBox())!.height
  expect(Math.abs(restored - after), 'the dock height was not remembered').toBeLessThan(24)
})

test('a shelf can be made, and filing media onto it does not hide it from All media', async () => {
  const folder = await invoke<Folder>(h.page, 'media:saveFolder', {
    id: '50-shelf',
    name: '50 Backgrounds',
    parentId: null
  })
  await invoke(h.page, 'media:update', assets[0].id, { folderId: folder.id })
  await h.page.waitForTimeout(500)

  await expect(dock().locator('text=50 Backgrounds'), 'the new shelf is not in the dock').toBeVisible()
  /*
   * All media is the whole library, not the files nobody has filed. It used to
   * be the null-folder bucket, so putting a picture on a shelf took it out of
   * the one place that claimed to hold everything — including out of the count
   * on its own chip.
   */
  await expect(cells(), 'filing an asset removed it from All media').toHaveCount(3)

  await dock().locator('button:has-text("50 Backgrounds")').click()
  await h.page.waitForTimeout(300)
  await expect(cells(), 'the shelf does not show what was filed onto it').toHaveCount(1)

  await dock().locator('button:has-text("All media")').click()
  await h.page.waitForTimeout(300)
})

test('deleting a shelf moves its media back rather than deleting files', async () => {
  const before = (await snapshot()).media.length
  await invoke(h.page, 'media:deleteFolder', '50-shelf')
  await h.page.waitForTimeout(500)

  const after = await snapshot()
  expect(after.media.length, 'deleting a shelf deleted the files on it').toBe(before)
  expect(
    after.media.find((a) => a.id === assets[0].id)?.folderId ?? null,
    'the asset was left pointing at a shelf that no longer exists'
  ).toBeNull()
  expect(after.mediaFolders.some((f) => f.id === '50-shelf')).toBe(false)
})

test('media can be reordered, and the order survives a restart', async () => {
  const before = await shelfOrder()
  expect(before.length).toBe(3)

  const reversed = [...before].reverse()
  const byName = new Map((await storeState<MediaAsset[]>(h.page, 'media')).map((a) => [a.name, a.id]))
  await invoke(h.page, 'media:reorder', reversed.map((n) => byName.get(n)!), null)
  await h.page.waitForTimeout(500)

  expect(await shelfOrder(), 'the order the operator set was not applied').toEqual(reversed)

  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(600)

  expect(
    await shelfOrder(),
    'the media index re-sorted itself by import date and threw the operator order away'
  ).toEqual(reversed)
})

test('double-clicking a media tile adds no slide: it only puts it on the media layer', async () => {
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items[0]
  await h.page.evaluate((id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
    }).__STORE__
    store.getState().setActiveItem(id)
  }, target.id)
  await h.page.waitForTimeout(400)

  /*
   * It used to add a slide, and a tile clicked twice in a hurry — sending a
   * background up — made slides nobody meant. Add as slide and dragging onto
   * the deck are the deliberate ways.
   */
  const before = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  const assetId = await cells().first().getAttribute('data-asset-id')
  await cells().first().dblclick()
  await expect
    .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).media?.assetId ?? null, { timeout: 6000 })
    .toBe(assetId)
  await h.page.waitForTimeout(600)
  const after = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  expect(after.slides.length, 'a double-click added a slide').toBe(before.slides.length)
  await invoke(h.page, 'program:clearMedia')
})

test('dragging a media tile onto the deck makes a slide from it', async () => {
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await h.page.evaluate((id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
    }).__STORE__
    store.getState().setActiveItem(id)
  }, target.id)
  await h.page.waitForTimeout(400)

  const before = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  /*
   * Onto the open item's first card: the sample playlist holds it, so the deck
   * shows the rest of the running order around it, and a drop goes to the item
   * it lands on (171-continuous-playlist.spec.ts).
   */
  await cells().nth(1).dragTo(openCard(0))

  await expect
    .poll(
      async () =>
        (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!.slides.length,
      { timeout: 8000 }
    )
    .toBe(before.slides.length + 1)
  // Outlined while the tile was held over it, and not once it was dropped: the deck kept its outline after a drop on an item.
  await expect(h.page.locator('[data-tour="slides"][class*="gridMediaDrop"], [data-tour="slides"] [class*="sectionMediaDrop"]')).toHaveCount(0)
})

/* ------------------------------------------------------------ selecting */

/*
 * "Unable to drag over to highlight multiple media items." The dock could only
 * ever hold one file in hand: no box to drag, no Ctrl or Shift, so clearing a
 * shelf or filing a batch of backgrounds was one file at a time.
 */

/** The ids of the tiles marked selected, in the order the dock shows them. */
const selectedIds = (): Promise<string[]> =>
  dock()
    .locator('[role="option"][aria-selected="true"]')
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.assetId ?? ''))

/** The ids of every tile, in the order the dock shows them. */
const tileIds = (): Promise<string[]> =>
  cells().evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.assetId ?? ''))

const grid = () => dock().locator('[data-dock-grid]')

/** A point in the grid's empty space, under the row of tiles and clear of the scrollbar. */
const emptySpace = async (x?: number): Promise<{ x: number; y: number }> => {
  const box = (await grid().boundingBox())!
  const last = (await cells().last().boundingBox())!
  const y = Math.min(box.y + box.height - 8, last.y + last.height + 24)
  expect(y, 'the dock has no empty space under its tiles to start a box in').toBeGreaterThan(last.y + last.height + 4)
  return { x: x ?? box.x + box.width - 40, y }
}

/** Clears the selection the way an operator would: a click on the empty space. */
const deselect = async (): Promise<void> => {
  // Mid-way across, clear of the toasts stacked at the window's right edge.
  const box = (await grid().boundingBox())!
  const at = await emptySpace(box.x + box.width / 2)
  await h.page.mouse.click(at.x, at.y)
  expect(await selectedIds()).toEqual([])
}

const setActive = async (id: string): Promise<void> => {
  await h.page.evaluate((itemId) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
    }).__STORE__
    store.getState().setActiveItem(itemId)
  }, id)
  await h.page.waitForTimeout(400)
}

test('dragging across the empty space selects every tile it touches, as it moves', async () => {
  await dock().locator('button:has-text("All media")').click()
  await h.page.waitForTimeout(300)
  await expect(cells()).toHaveCount(3)
  const ids = await tileIds()
  const first = (await cells().nth(0).boundingBox())!
  const second = (await cells().nth(1).boundingBox())!

  // From under the second tile, up and left into the first: the box touches those two.
  const start = await emptySpace(second.x + second.width / 2)
  await h.page.mouse.move(start.x, start.y)
  await h.page.mouse.down()
  await h.page.mouse.move(first.x + first.width / 2, first.y + first.height / 2, { steps: 12 })
  await expect(dock().locator('[data-dock-marquee]'), 'no box is drawn while dragging').toBeVisible()
  expect(await selectedIds(), 'the tiles were not selected while the box was still being drawn').toEqual(ids.slice(0, 2))
  await h.page.mouse.up()
  await expect(dock().locator('[data-dock-marquee]'), 'the box stayed after the button came up').toHaveCount(0)
  expect(await selectedIds()).toEqual(ids.slice(0, 2))

  // The whole row, from the far corner.
  const corner = await emptySpace()
  await h.page.mouse.move(corner.x, corner.y)
  await h.page.mouse.down()
  await h.page.mouse.move(first.x + 4, first.y + 4, { steps: 12 })
  await h.page.mouse.up()
  expect(await selectedIds(), 'a box across the row did not take every tile in it').toEqual(ids)

  // Selected tiles are marked, and a click on the empty space clears them.
  await expect(cells().first()).toHaveClass(/dockCellSelected/)
  await h.page.mouse.click(corner.x, corner.y)
  expect(await selectedIds(), 'a click on the empty space left tiles selected').toEqual([])
})

test('Ctrl and Shift build a selection without putting anything on the screens', async () => {
  await invoke(h.page, 'program:clearMedia')
  const ids = await tileIds()

  await cells().nth(0).click({ modifiers: ['ControlOrMeta'] })
  expect(await selectedIds()).toEqual([ids[0]])
  await cells().nth(2).click({ modifiers: ['ControlOrMeta'] })
  expect(await selectedIds(), 'Ctrl-click did not add a tile').toEqual([ids[0], ids[2]])
  await cells().nth(0).click({ modifiers: ['ControlOrMeta'] })
  expect(await selectedIds(), 'Ctrl-click did not take a selected tile back out').toEqual([ids[2]])
  // Shift takes the run from the last tile clicked, the first one.
  await cells().nth(2).click({ modifiers: ['Shift'] })
  expect(await selectedIds(), 'Shift-click did not select the range').toEqual(ids)

  const state = await invoke<{ media: unknown }>(h.page, 'program:state')
  expect(state.media, 'selecting with a modifier put a file on the media layer').toBeNull()

  await h.page.keyboard.press('Escape')
  expect(await selectedIds(), 'Esc did not clear the selection').toEqual([])
  await h.page.keyboard.press('ControlOrMeta+A')
  expect(await selectedIds(), 'Ctrl+A in the dock did not select every tile').toEqual(ids)
  await h.page.keyboard.press('Escape')

  // A plain click is still one tile, and still onto the media layer.
  await cells().nth(1).click()
  expect(await selectedIds()).toEqual([ids[1]])
  await expect
    .poll(async () => ((await invoke<{ media: { assetId?: string } | null }>(h.page, 'program:state')).media?.assetId) ?? null)
    .toBe(ids[1])
  await invoke(h.page, 'program:clearMedia')
  await deselect()
})

test('several selected tiles are deleted together, after one question that counts them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-media-'))
  const files = ['50-doomed-a.png', '50-doomed-b.png'].map((name, i) => {
    const file = join(dir, name)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(`50-doomed-${i}`)]))
    return file
  })
  const doomed = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  expect(doomed).toHaveLength(2)
  await expect(cells()).toHaveCount(5)

  const tile = (a: MediaAsset) => dock().locator(`[data-asset-id="${a.id}"]`)
  await tile(doomed[0]).click({ modifiers: ['ControlOrMeta'] })
  await tile(doomed[1]).click({ modifiers: ['ControlOrMeta'] })
  await tile(doomed[1]).click({ button: 'right' })

  // The selection's menu: what makes sense for many, and nothing that holds only one.
  await expect(h.page.getByRole('menuitem', { name: /^Add 2 as slides/ })).toBeVisible()
  await expect(h.page.getByRole('menuitem', { name: /^Move 2 files to/ })).toBeVisible()
  await expect(h.page.getByRole('menuitem', { name: /Send to media layer/ })).toHaveCount(0)
  await expect(h.page.getByRole('menuitem', { name: /Show in folder/ })).toHaveCount(0)
  await h.page.getByRole('menuitem', { name: /^Delete 2 files/ }).click()

  const ask = h.page.getByRole('dialog', { name: 'Delete 2 files?' })
  await expect(ask, 'deleting a selection did not ask first, with the count').toBeVisible()
  // Nothing uses them, so there is no cue to delete alone: a file on no list and no slide is one nobody could find.
  await expect(ask).not.toContainText('Used in')
  await expect(ask.getByRole('button', { name: /^Delete cue/ })).toHaveCount(0)
  await ask.getByRole('button', { name: TO_BIN }).click()

  await expect.poll(async () => (await tileIds()).length, { timeout: 8000 }).toBe(3)
  const left = await invoke<MediaAsset[]>(h.page, 'media:list')
  expect(left.some((a) => doomed.some((d) => d.id === a.id)), 'a selected file survived the delete').toBe(false)
  const info = await invoke<{ paths: { media: string } }>(h.page, 'app:info')
  for (const a of doomed) {
    expect(existsSync(join(info.paths.media, a.file)), `${a.name} is still in the media folder`).toBe(false)
    expect(existsSync(join(h.userData, 'bin', a.name)), `${a.name} is not in the bin under its own name`).toBe(true)
  }
})

test('a selection with a file on the screens deletes the rest, and keeps that one selected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-media-'))
  const files = ['50-shown.png', '50-spare.png'].map((name, i) => {
    const file = join(dir, name)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(`50-partial-${i}`)]))
    return file
  })
  const [shown, spare] = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  const tile = (a: MediaAsset) => dock().locator(`[data-asset-id="${a.id}"]`)
  await expect(tile(spare)).toBeVisible()

  // A plain click puts it on the media layer; Ctrl adds the other without sending it.
  await tile(shown).click()
  await expect
    .poll(async () => (await invoke<ProgramState>(h.page, 'program:state')).media?.assetId ?? null, { timeout: 6000 })
    .toBe(shown.id)
  await tile(spare).click({ modifiers: ['ControlOrMeta'] })
  await tile(spare).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Delete 2 files/ }).click()
  await h.page.getByRole('dialog', { name: 'Delete 2 files?' }).getByRole('button', { name: TO_BIN }).click()

  // Main's words alone: a "could not delete" in front would say nothing went.
  await expect(
    h.page.getByText(/^1 file is live and was not deleted\./).first(),
    'the refusal did not say the rest went, or said nothing went'
  ).toBeVisible()
  await expect.poll(async () => (await tileIds()).includes(spare.id), { timeout: 8000 }).toBe(false)
  expect((await tileIds()).includes(shown.id), 'the file on the screens was deleted').toBe(true)
  expect(await selectedIds(), 'the selection still held the deleted file, or lost the kept one').toEqual([shown.id])

  await invoke(h.page, 'program:clearMedia')
  await invoke(h.page, 'media:delete', shown.id, 'permanently')
  await expect.poll(async () => (await tileIds()).length, { timeout: 8000 }).toBe(3)
})

test('Delete cue takes a file out of the dock and leaves the slide its picture; Move to Recycle Bin takes it from both', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-media-'))
  const file = join(dir, '50-on-a-slide.png')
  writeFileSync(file, Buffer.concat([PNG, Buffer.from('50-on-a-slide')]))
  const [pic] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  const tile = dock().locator(`[data-asset-id="${pic.id}"]`)
  await expect(tile).toBeVisible()
  const song: ServiceItem = {
    id: '50-uses-a-picture',
    name: '50 Uses a picture',
    kind: 'song',
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: null,
    tags: [],
    slides: [
      {
        id: '50-uses-s1',
        kind: 'image',
        background: { type: 'image', value: '', assetId: pic.id, fit: 'cover' },
        layers: [],
        transition: { kind: 'none', duration: 0 }
      } as ServiceItem['slides'][number]
    ],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'library:saveItem', song)

  await tile.click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Delete/ }).first().click()
  const ask = h.page.getByRole('dialog', { name: 'Delete “50-on-a-slide.png”?' })
  await expect(ask).toContainText('Used in “50 Uses a picture”')
  await expect(ask.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await ask.getByRole('button', { name: 'Delete cue', exact: true }).click()
  await expect.poll(async () => (await tileIds()).includes(pic.id), { timeout: 8000 }).toBe(false)
  // Kept for the slide, as ProPresenter's media bin leaves its presentations alone: it still has an address to draw from.
  const address = async (): Promise<string | undefined> => (await invoke<Record<string, string>>(h.page, 'media:urls'))[pic.id]
  expect(await address(), 'the slide lost its picture').toBeTruthy()

  // Added again it is the same file, and this time it goes from the slide too.
  await invoke(h.page, 'media:import', [file])
  await expect(tile).toBeVisible()
  await tile.click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Delete/ }).first().click()
  await ask.getByRole('button', { name: TO_BIN }).click()
  await expect.poll(async () => (await tileIds()).includes(pic.id), { timeout: 8000 }).toBe(false)
  expect(await address(), 'the file is still served').toBeUndefined()
  const gone = join(h.userData, 'bin', '50-on-a-slide.png')
  expect(existsSync(gone)).toBe(true)

  // Restored from the bin, which puts it back where it went from: in the dock again, and on the slide.
  const info = await invoke<{ paths: { media: string } }>(h.page, 'app:info')
  renameSync(gone, join(info.paths.media, 'deleted', '50-on-a-slide.png'))
  await expect(tile, 'a file put back from the bin did not come back').toBeVisible({ timeout: 10_000 })
  await expect.poll(address).toBeTruthy()

  await invoke(h.page, 'library:deleteItem', song.id)
  await invoke(h.page, 'media:delete', pic.id, 'permanently')
  await expect.poll(async () => (await tileIds()).includes(pic.id), { timeout: 8000 }).toBe(false)
})

test('a drag carries the selection: onto the deck as slides, and to a new place on the shelf', async () => {
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await setActive(target.id)
  const ids = await tileIds()

  await cells().nth(0).click({ modifiers: ['ControlOrMeta'] })
  await cells().nth(1).click({ modifiers: ['ControlOrMeta'] })
  const before = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  // Onto the open item, among the playlist's others: see the drop above.
  await cells().nth(1).dragTo(openCard(0))
  await expect
    .poll(
      async () => (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!.slides.length,
      { timeout: 8000, message: 'dropping two selected tiles on the deck did not add two slides' }
    )
    .toBe(before.slides.length + 2)
  const after = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  expect(after.slides.slice(-2).map((s) => s.background.assetId), 'the slides are not the selection, in order').toEqual(
    ids.slice(0, 2)
  )
  await deselect()

  /*
   * Reordering All media, with one of the files filed on a shelf: All media
   * is every shelf at once, and a drop there used to unfile everything it
   * reordered.
   */
  await invoke(h.page, 'media:saveFolder', { id: '50-keep', name: '50 Keep', parentId: null })
  await invoke(h.page, 'media:move', [ids[2]], '50-keep')
  await h.page.waitForTimeout(400)
  await dock().locator('button:has-text("All media")').click()
  await h.page.waitForTimeout(300)

  await cells().nth(1).click({ modifiers: ['ControlOrMeta'] })
  await cells().nth(2).click({ modifiers: ['ControlOrMeta'] })
  const firstBox = (await cells().nth(0).boundingBox())!
  await cells().nth(2).dragTo(cells().nth(0), { targetPosition: { x: 6, y: firstBox.height / 2 } })
  await expect
    .poll(tileIds, { timeout: 8000, message: 'the two selected tiles did not move together before the first' })
    .toEqual([ids[1], ids[2], ids[0]])

  const media = await storeState<MediaAsset[]>(h.page, 'media')
  expect(media.find((a) => a.id === ids[2])?.folderId, 'reordering All media took a file off its shelf').toBe('50-keep')
  expect(media.find((a) => a.id === ids[1])?.folderId ?? null).toBeNull()
  await deselect()
  await invoke(h.page, 'media:deleteFolder', '50-keep')
})

test('a drag that opens a shelf and ends elsewhere leaves nothing carried, and still files tiles', async () => {
  /*
   * Hovering a shelf opens it mid-drag, which takes the tile the drag began
   * on off the page. Its dragend never reached the dock, so the files stayed
   * dimmed, and the next unrelated drop on the grid filed them onto the shelf.
   */
  await invoke(h.page, 'media:saveFolder', { id: '50-hover', name: '50 Hover', parentId: null })
  await dock().locator('button:has-text("All media")').click()
  await h.page.waitForTimeout(300)
  const ids = await tileIds()
  await invoke(h.page, 'media:move', [ids[2]], '50-hover')
  await h.page.waitForTimeout(300)
  const folderOf = async (id: string): Promise<string | null> =>
    (await storeState<MediaAsset[]>(h.page, 'media')).find((a) => a.id === id)?.folderId ?? null

  /** Picks up a tile and holds it over the shelf until the shelf opens; the drag is left unfinished. */
  const pickUpOverShelf = async (id: string): Promise<void> => {
    await h.page.evaluate((assetId) => {
      const dt = new DataTransfer()
      ;(window as unknown as { __dragData: DataTransfer }).__dragData = dt
      const fire = (el: Element, type: string): void => {
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
      }
      fire(document.querySelector(`[data-media-dock] button[data-asset-id="${assetId}"]`)!, 'dragstart')
    }, id)
    // A real drag reaches the shelf a moment later, once the dock has taken up what it carries.
    await h.page.waitForTimeout(50)
    await h.page.evaluate(() => {
      const dt = (window as unknown as { __dragData: DataTransfer }).__dragData
      document
        .querySelector('[data-media-dock] [data-shelf-id="50-hover"]')!
        .dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    })
    await expect(dock().locator('[data-bin-crumbs]'), 'holding a tile over the shelf did not open it').toContainText('50 Hover')
    await expect(dock().locator(`button[data-asset-id="${id}"]`)).toHaveCount(0)
  }

  // Cancelled with Esc: no dragend reaches the page. The first mouse movement after it ends the drag.
  await pickUpOverShelf(ids[0])
  await h.page.waitForTimeout(1200)
  await h.page.mouse.move(20, 20)
  await h.page.mouse.move(40, 40)
  await dock().locator('button:has-text("All media")').click()
  await expect(dock().locator('button[data-dragging]'), 'the tile is still dimmed after the drag was cancelled').toHaveCount(0)

  // Something else dropped on the open shelf, with the tile drag never finished, files nothing.
  await pickUpOverShelf(ids[0])
  await h.page.evaluate(() => {
    const dt = new DataTransfer()
    dt.setData('text/plain', 'line one of song A')
    const grid = document.querySelector('[data-media-dock] [data-dock-grid]')!
    grid.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    grid.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await h.page.waitForTimeout(500)
  expect(await folderOf(ids[0]), 'an unrelated drop filed the last tile dragged onto the shelf').toBeNull()

  // A real cross-shelf move: picked up in All media, hovered over the shelf, dropped on a tile there.
  await dock().locator('button:has-text("All media")').click()
  await pickUpOverShelf(ids[0])
  await h.page.evaluate((onto) => {
    const dt = (window as unknown as { __dragData: DataTransfer }).__dragData
    const tile = document.querySelector(`[data-media-dock] button[data-asset-id="${onto}"]`)!
    tile.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
    tile.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, ids[2])
  await expect.poll(() => folderOf(ids[0]), { message: 'the tile was not filed onto the shelf it was dropped on' }).toBe('50-hover')
  await expect(dock().locator('button[data-dragging]')).toHaveCount(0)

  await dock().locator('button:has-text("All media")').click()
  await invoke(h.page, 'media:deleteFolder', '50-hover')
  await h.page.waitForTimeout(300)
  await deselect()
})

test('a box drawn to the edge scrolls the shelf and keeps selecting what comes into view', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-media-'))
  const files = Array.from({ length: 36 }, (_, i) => {
    const file = join(dir, `50-many-${String(i).padStart(2, '0')}.png`)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(`50-many-${i}`)]))
    return file
  })
  const many = await invoke<MediaAsset[]>(h.page, 'media:import', files)
  try {
    await expect(cells()).toHaveCount(39)
    const scroller = await grid().evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }))
    expect(scroller.scroll, 'the shelf does not scroll, so there is nothing to test').toBeGreaterThan(scroller.client + 40)

    // The padding right of the first row is empty space; draw from there down past the bottom edge.
    const box = (await grid().boundingBox())!
    const width = await grid().evaluate((el) => el.clientWidth)
    const first = (await cells().first().boundingBox())!
    await h.page.mouse.move(box.x + width - 4, first.y + 10)
    await h.page.mouse.down()
    await h.page.mouse.move(box.x + 20, box.y + box.height - 4, { steps: 10 })
    await expect
      .poll(() => grid().evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1), {
        timeout: 8000,
        message: 'holding the box at the bottom edge did not scroll the shelf to its end'
      })
      .toBe(true)
    await h.page.mouse.up()
    const last = await tileIds()
    expect(await selectedIds(), 'the tiles scrolled into the box were not selected').toContain(last[last.length - 1])
    expect((await selectedIds()).length).toBe(39)
  } finally {
    await invoke(h.page, 'media:delete', many.map((a) => a.id), 'permanently')
    await expect(cells()).toHaveCount(3)
  }
})

test('deck hotkeys do not fire from inside the dock', async () => {
  /*
   * The dock is shown inside the section that owns the deck's key handler,
   * and was once drawn as part of it. Delete on a media tile used to open
   * "delete these slides" for the deck above — destructive, and aimed at
   * something the operator was not even looking at.
   */
  const items = await storeState<ServiceItem[]>(h.page, 'items')
  const target = items.find((i) => i.slides.length > 0)!
  await h.page.evaluate((id) => {
    const store = (window as unknown as {
      __STORE__: { getState: () => { setActiveItem: (i: string) => void } }
    }).__STORE__
    store.getState().setActiveItem(id)
  }, target.id)
  await h.page.waitForTimeout(400)

  const before = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!
  await cells().first().click()
  await h.page.keyboard.press('Delete')
  await h.page.waitForTimeout(500)

  await expect(
    h.page.getByRole('dialog', { name: /^Delete \d+ slides?\?$/ }),
    'Delete on a media tile opened the deck’s delete-slides dialog'
  ).toHaveCount(0)
  // It is the dock's own Delete now: the selected file, after asking.
  const ask = h.page.getByRole('dialog', { name: /^Delete “.+”\?$/ })
  await expect(ask, 'Delete on a selected tile did not ask to delete it').toBeVisible()
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await invoke(h.page, 'program:clearMedia')
  expect(
    (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === target.id)!.slides.length,
    'a keystroke aimed at the dock removed slides from the deck'
  ).toBe(before.slides.length)
})

test('the dock cannot be dragged tall enough to swallow the deck', async () => {
  /*
   * Panels clamp to pixels and never consult the container, so a ceiling set
   * near the window height would let the dock take the whole stage at the
   * smallest supported window and leave no slides and no obvious way back.
   */
  await h.app.evaluate(async ({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1180, 700)
  })
  await h.page.waitForTimeout(400)

  const handle = h.page.locator('[data-panel-group="serviceStage"] [role="separator"]').first()
  const box = (await handle.boundingBox())!
  await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await h.page.mouse.down()
  await h.page.mouse.move(box.x + box.width / 2, 0, { steps: 14 })
  await h.page.mouse.up()
  await h.page.waitForTimeout(400)

  const deck = await h.page.locator('[data-tour="slides"]').first().boundingBox()
  expect(deck, 'the deck vanished entirely').not.toBeNull()
  expect(deck!.height, 'the dock was allowed to collapse the deck to nothing').toBeGreaterThan(80)
})
