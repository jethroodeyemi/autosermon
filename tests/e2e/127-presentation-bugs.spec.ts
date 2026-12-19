/**
 * Regressions from the Presentation-screen click audit.
 *
 * Each of these was a report from reading the code, not from a Sunday, and
 * each would have broken a real service: a double-click that fired a slide's
 * actions three times; "Add to quick outputs" and "+ New playlist" that
 * quietly moved the deck, or filed a container item into whatever running
 * order was open; deleting the active playlist jumping the sidebar to a
 * stranger's running order while the deck kept the old item; Split
 * flattening a title-and-body slide into a repeated body; Select All picking
 * up slides a filter was hiding; a Delete key that always confirmed where
 * the menu never did, and an empty item's phantom selection claiming a
 * slide was deleted when nothing was; media shelves that silently ate
 * desktop files, or un-filed a tile the moment it touched "All media"; a
 * media dialog that invented a throwaway "Media" item instead of asking for
 * one; "Edit scripture theme" opening the theme of whichever output it was
 * last opened for; and the output picker claiming "All outputs" over a preview that had
 * quietly fallen back to one. The coordinator asked that the same
 * double-click fix on the Bible screen's rows (VerseCard, DetectedPanel) be
 * proven here too, since it shares the Presentation deck's root cause.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeId, textSlide } from '../../src/shared/defaults'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type {
  Detection,
  Folder,
  Layer,
  MediaAsset,
  Playlist,
  ProgramState,
  ServiceItem,
  Slide,
  Verse
} from '../../src/shared/types'

let h: Harness
const SCRATCH = mkdtempSync(join(tmpdir(), 'autosermon-e2e-127-'))

/** A one-pixel PNG; each file gets its own extra byte so the importer never dedupes two fixtures as one. */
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

const playlist = (name: string, itemIds: string[]): Playlist => ({
  id: makeId(),
  name,
  itemIds,
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const saveItem = (it: ServiceItem): Promise<ServiceItem> => invoke<ServiceItem>(h.page, 'library:saveItem', it)
const savePlaylist = (p: Playlist): Promise<Playlist> => invoke<Playlist>(h.page, 'library:savePlaylist', p)
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const toast = (text: string | RegExp): Locator => h.page.getByRole('status').filter({ hasText: text })

const setActiveItem = (id: string | null): Promise<void> =>
  h.page.evaluate((x) => window.__STORE__.getState().setActiveItem(x), id)

/** Opens an item on the deck and waits for its first card (or the empty state, for 0 slides). */
async function open(target: ServiceItem): Promise<void> {
  await goTo(h.page, 'service')
  // A filter left on by an earlier test would hide every card below.
  await h.page.evaluate(() => window.__STORE__.getState().setSlideFilter(''))
  await setActiveItem(target.id)
  if (target.slides.length > 0) {
    await expect(card(target.slides.length - 1)).toBeVisible({ timeout: 8000 })
  } else {
    await expect(h.page.locator('[data-tour="slides"]')).toBeVisible({ timeout: 8000 })
  }
}

const card = (index: number): Locator => h.page.locator(`[data-tour="slides"] [data-slide-index="${index}"]`).first()

/** Which cards the grid currently shows as selected — a CSS-module class, not store state. */
const selectedNow = (): Promise<number[]> =>
  h.page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-slide-index]'))
      .filter((el) => el.querySelector('[class*="thumbSelected"]'))
      .map((el) => Number(el.getAttribute('data-slide-index')))
  )

/** A key sent to the deck by dispatch, so it reaches the stage's handler whether or not a card has focus. */
const deckKey = (init: Record<string, unknown>): Promise<void> =>
  h.page.locator('[data-tour="slides"]').first().dispatchEvent('keydown', { bubbles: true, cancelable: true, ...init })

/**
 * Counts calls to the store's `goLive`, the one path every "send it live"
 * action funnels through.
 *
 * Re-wraps the ORIGINAL function every time, not whatever is there now: this
 * spec calls it once per test on one shared harness, and wrapping an already
 * -wrapped `goLive` would count every real call twice over.
 */
async function watchGoLive(): Promise<void> {
  await h.page.evaluate(() => {
    const w = window as unknown as {
      __GO_LIVE_ORIGINAL__?: (...a: unknown[]) => unknown
      __GO_LIVE_CALLS__: number
    }
    const state = window.__STORE__.getState()
    if (!w.__GO_LIVE_ORIGINAL__) w.__GO_LIVE_ORIGINAL__ = state.goLive
    w.__GO_LIVE_CALLS__ = 0
    state.goLive = ((...args: unknown[]) => {
      w.__GO_LIVE_CALLS__ += 1
      return w.__GO_LIVE_ORIGINAL__!(...args)
    }) as typeof state.goLive
  })
}
const goLiveCalls = (): Promise<number> =>
  h.page.evaluate(() => (window as unknown as { __GO_LIVE_CALLS__?: number }).__GO_LIVE_CALLS__ ?? 0)

/** Builds a real DataTransfer from files on disk via a hidden input, so a drop handler sees real `File`s. */
async function filesDataTransfer(page: Page, paths: string[]) {
  await page.evaluate(() => {
    const el = document.createElement('input')
    el.type = 'file'
    el.multiple = true
    el.id = '__e2e_127_drop__'
    el.style.cssText = 'position:fixed;left:-9999px;top:-9999px'
    document.body.appendChild(el)
  })
  await page.locator('#__e2e_127_drop__').setInputFiles(paths)
  const dt = await page.evaluateHandle(() => new DataTransfer())
  await page.evaluate((transfer) => {
    const input = document.getElementById('__e2e_127_drop__') as HTMLInputElement
    for (const f of Array.from(input.files ?? [])) transfer.items.add(f)
    input.remove()
  }, dt)
  return dt
}

async function dropFiles(page: Page, target: Locator, paths: string[]): Promise<void> {
  const dt = await filesDataTransfer(page, paths)
  await target.dispatchEvent('dragover', { dataTransfer: dt })
  await target.dispatchEvent('drop', { dataTransfer: dt })
}

/* ======================================================================== */
/*  1. A double-click sends a slide, or a verse, live twice — not three times */
/* ======================================================================== */

test.describe('a double-click does not send the same thing live a third time', () => {
  test('the slide deck (SlideCard)', async () => {
    const it = await saveItem(item('127 Double-click deck', [textSlide('One'), textSlide('Two')]))
    await open(it)
    await invoke(h.page, 'program:clear')
    await watchGoLive()

    await card(1).dblclick()
    await expect.poll(async () => (await program()).content?.type).toBe('slide')

    // A plain click is the go-live gesture here by design. The second click
    // of a double-click only selects, and the dblclick sends nothing: sent
    // twice, a slide's actions ran twice (a timer skipped a session).
    expect(await goLiveCalls(), 'a double-click goes live once').toBe(1)
  })

  test('a Bible detection row (DetectedPanel)', async () => {
    await goTo(h.page, 'bible')
    await invoke(h.page, 'program:clear')
    const [ref] = await invoke<Array<{ book: string; bookIndex: number; chapter: number; verse: number }>>(
      h.page,
      'bible:parseRef',
      'John 3:16'
    )
    const verses = await invoke<Verse[]>(h.page, 'bible:verses', 'KJV', ref)
    const detection: Detection = {
      id: '127-det-john316',
      kind: 'direct',
      ref: verses[0].ref,
      verses,
      confidence: 99,
      sourceText: '127 spec',
      at: Date.now(),
      starred: false,
      read: false,
      wentLive: false
    }
    await h.page.evaluate((d) => window.__STORE__.setState({ detections: [d] }), detection)
    await watchGoLive()

    await h.page.locator(`[data-row-id="${detection.id}"]`).dblclick()
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    expect(await goLiveCalls(), 'a double-click must not go live a third time').toBe(2)
  })

  test('a Bible chapter verse card (VerseCard)', async () => {
    await goTo(h.page, 'bible')
    await invoke(h.page, 'program:clear')
    await h.page.evaluate(() => window.__STORE__.getState().setVerseTab('bible'))
    await h.page.evaluate(() => window.__STORE__.getState().loadChapter('John 3'))
    await expect.poll(() => storeState<number>(h.page, 'chapterVerses.length')).toBeGreaterThan(0)
    await watchGoLive()

    const row = h.page.locator('article').filter({ hasText: 'John 3:16' })
    await expect(row).toBeVisible({ timeout: 8000 })
    await row.dblclick()
    await expect.poll(async () => (await program()).content?.type).toBe('scripture')
    expect(await goLiveCalls(), 'a double-click must not go live a third time').toBe(2)
  })
})

/* ======================================================================== */
/*  2. "Add to quick outputs" and "+ New playlist" no longer move the deck   */
/* ======================================================================== */

test.describe('quick outputs and new playlists leave the running order and deck alone', () => {
  test('the first "Add to quick outputs" does not move the deck or join the open playlist', async () => {
    const source = await saveItem(item('127 Quick Outputs Source', [textSlide('Send this one')]))
    const pl = await savePlaylist(playlist('127 Open Order', [source.id]))
    await goTo(h.page, 'service')
    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), pl.id)
    await setActiveItem(source.id)
    await expect(card(0)).toBeVisible({ timeout: 8000 })

    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Add to quick outputs' }).click()
    await expect(toast('Added to')).toBeVisible()

    expect(await storeState<string | null>(h.page, 'activeItemId'), 'the deck moved to the new container item').toBe(
      source.id
    )
    const playlists = await storeState<Playlist[]>(h.page, 'playlists')
    const openOrder = playlists.find((p) => p.id === pl.id)!
    expect(openOrder.itemIds, 'quick outputs was filed into the open running order').toEqual([source.id])

    const items = await storeState<ServiceItem[]>(h.page, 'items')
    const quick = items.find((i) => i.name === 'Quick outputs')
    expect(quick, 'quick outputs was never created').toBeTruthy()
    expect(quick!.slides).toHaveLength(1)
  })

  test('"+ New playlist" does not empty the deck', async () => {
    const source = await saveItem(item('127 New Playlist Source', [textSlide('Still on the deck')]))
    await goTo(h.page, 'service')
    await setActiveItem(source.id)
    await expect(card(0)).toBeVisible({ timeout: 8000 })

    // The + beside Playlists is a menu: a playlist, or a playlist folder.
    await h.page.getByRole('button', { name: 'New playlist or folder', exact: true }).click()
    await h.page.getByRole('menuitem', { name: 'New playlist', exact: true }).click()
    const dialog = h.page.getByRole('dialog', { name: 'New playlist' })
    await dialog.getByRole('textbox').fill('127 Fresh Playlist')
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toHaveCount(0)

    expect(await storeState<string | null>(h.page, 'activeItemId'), 'the deck was emptied').toBe(source.id)
  })
})

/* ======================================================================== */
/*  3. Deleting the active playlist no longer jumps to an unrelated one      */
/* ======================================================================== */

test.describe('deleting the active playlist', () => {
  test('clears the active playlist instead of guessing a replacement', async () => {
    const a = await saveItem(item('127 Delete-Active A', [textSlide('A')]))
    const doomed = await savePlaylist(playlist('127 Doomed Order', [a.id]))
    // A second, unrelated playlist: the old code jumped to whichever of
    // these happened to sort first, with nothing to do with what was open.
    await savePlaylist(playlist('127 Unrelated Order', []))

    await goTo(h.page, 'service')
    await h.page.evaluate((id) => window.__STORE__.getState().setActivePlaylist(id), doomed.id)
    await setActiveItem(a.id)
    await h.page.evaluate(
      (id) => window.__STORE__.getState().deletePlaylist(id),
      doomed.id
    )

    await expect.poll(() => storeState<string | null>(h.page, 'activePlaylistId')).toBeNull()
    expect(
      await storeState<string | null>(h.page, 'activeItemId'),
      'the deck changed even though the item it shows was never deleted'
    ).toBe(a.id)
  })
})

/* ======================================================================== */
/*  4. Split no longer mangles a slide with more than one text layer         */
/* ======================================================================== */

/** A slide with two independent text layers: a title and a body, as a theme template makes one. */
function twoLayerSlide(title: string, body: string): Slide {
  const base = textSlide(`${title}\n\n${body}`)
  const [layer] = base.layers as Extract<Layer, { kind: 'text' }>[]
  return {
    ...base,
    layers: [
      { ...layer, id: makeId(), text: title },
      { ...layer, id: makeId(), text: body }
    ]
  }
}

test.describe('Split', () => {
  test('leaves a slide with more than one text layer alone', async () => {
    const slide = twoLayerSlide('A Title', 'A body paragraph\n\nAnother body paragraph')
    const it = await saveItem(item('127 Split Multi-layer', [slide]))
    await open(it)

    await card(0).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: 'Split' }).click()
    await expect(toast('Nothing to split.')).toBeVisible()

    const after = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === it.id)!
    expect(after.slides, 'a multi-layer slide was split and lost its body').toHaveLength(1)
    const texts = (after.slides[0].layers as Extract<Layer, { kind: 'text' }>[]).map((l) => l.text)
    expect(texts).toEqual(['A Title', 'A body paragraph\n\nAnother body paragraph'])
  })
})

/* ======================================================================== */
/*  5. Select All and Delete on the deck                                     */
/* ======================================================================== */

test.describe('the deck keys', () => {
  test('Select all (Mod+A) only selects what the filter shows', async () => {
    const it = await saveItem(
      item('127 Filtered Select All', [
        textSlide('Keeps the lions roaring'),
        textSlide('Nothing to do with the filter'),
        textSlide('Lions again, a second time')
      ])
    )
    await open(it)
    await h.page.getByLabel('Filter slides').fill('lions')
    await expect(card(0)).toBeVisible()
    await expect(card(1)).toHaveCount(0)

    await deckKey({ key: 'a', ctrlKey: true })
    await expect.poll(selectedNow).toEqual([0, 2])
  })

  test('Delete on an item with no slides does nothing, and says nothing was deleted', async () => {
    const empty = await saveItem(item('127 Empty Item Delete', []))
    await open(empty)

    await deckKey({ key: 'Delete' })
    await expect(h.page.getByRole('dialog', { name: 'Delete slides' })).toHaveCount(0)
    await expect(toast(/Deleted/)).toHaveCount(0)
    const after = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === empty.id)!
    expect(after.slides).toHaveLength(0)
  })

  test('the Delete key and the menu Delete agree: one slide removes at once, several ask first', async () => {
    const it = await saveItem(item('127 Delete Consistency', [textSlide('Only one'), textSlide('And two')]))
    await open(it)

    // The menu's Delete on a single slide has never asked first. (Its label
    // and its shortcut hint are both literally "Delete" off a Mac, hence the
    // prefix match rather than an exact one.)
    await card(1).click({ button: 'right' })
    await h.page.getByRole('menuitem', { name: /^Delete/ }).click()
    await expect(h.page.getByRole('dialog', { name: 'Delete slides' })).toHaveCount(0)
    await expect.poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === it.id)!.slides.length).toBe(1)

    // The Delete key on the one remaining slide now matches: no confirm.
    await card(0).click()
    await deckKey({ key: 'Delete' })
    await expect(h.page.getByRole('dialog', { name: 'Delete slides' })).toHaveCount(0)
    await expect.poll(async () => (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.id === it.id)!.slides.length).toBe(0)
  })
})

/* ======================================================================== */
/*  6. Media dock: desktop files on a shelf, and "All media" is not a shelf  */
/* ======================================================================== */

test.describe('media dock shelves', () => {
  test('a file dropped on a shelf is imported straight onto it', async () => {
    await goTo(h.page, 'service')
    const shelf: Folder = { id: '127-shelf-a', name: '127 Shelf A', parentId: null }
    await invoke(h.page, 'media:saveFolder', shelf)
    await h.page.waitForTimeout(150)

    const before = await storeState<MediaAsset[]>(h.page, 'media')
    await dropFiles(h.page, h.page.locator(`[data-shelf-id="${shelf.id}"]`), [pngFile('127-shelf-drop.png')])

    await expect
      .poll(async () => (await storeState<MediaAsset[]>(h.page, 'media')).length)
      .toBe(before.length + 1)
    const added = (await storeState<MediaAsset[]>(h.page, 'media')).find(
      (a) => !before.some((b) => b.id === a.id)
    )!
    expect(added.folderId, 'the file dropped on the shelf did not land on it').toBe(shelf.id)
  })

  test('a file dropped on "All media" is imported, not ignored', async () => {
    await goTo(h.page, 'service')
    const before = await storeState<MediaAsset[]>(h.page, 'media')
    await dropFiles(
      h.page,
      h.page.locator('[data-bin-sidebar] button:has-text("All media")'),
      [pngFile('127-allmedia-drop.png')]
    )
    await expect
      .poll(async () => (await storeState<MediaAsset[]>(h.page, 'media')).length)
      .toBe(before.length + 1)
  })

  test('dragging a filed tile onto "All media" does not un-file it', async () => {
    await goTo(h.page, 'service')
    const shelf: Folder = { id: '127-shelf-b', name: '127 Shelf B', parentId: null }
    await invoke(h.page, 'media:saveFolder', shelf)
    const asset = (await invoke<MediaAsset[]>(h.page, 'media:import', [pngFile('127-filed.png')]))[0]
    await invoke(h.page, 'media:move', [asset.id], shelf.id)
    await h.page.waitForTimeout(150)

    const dt = await h.page.evaluateHandle((id) => {
      const transfer = new DataTransfer()
      transfer.setData('application/x-autosermon-media', id)
      return transfer
    }, asset.id)
    const allMedia = h.page.locator('[data-bin-sidebar] button:has-text("All media")')
    await allMedia.dispatchEvent('dragover', { dataTransfer: dt })
    await allMedia.dispatchEvent('drop', { dataTransfer: dt })
    await h.page.waitForTimeout(200)

    const after = (await storeState<MediaAsset[]>(h.page, 'media')).find((a) => a.id === asset.id)!
    expect(after.folderId, 'dropping a tile on All media took it off its shelf').toBe(shelf.id)
  })
})

/* ======================================================================== */
/*  7. "Open media library…" opens the library, not the source picker       */
/* ======================================================================== */

test.describe('"Open media library…"', () => {
  test('opens the library grid directly, not the four-tile source picker', async () => {
    // A tile to make sure the grid (rather than the "no media yet" empty
    // state) is what is on screen, so the blank-space right-click lands
    // where this test means it to.
    await invoke(h.page, 'media:import', [pngFile('127-open-library.png')])
    await goTo(h.page, 'service')
    await expect(h.page.locator('[data-dock-grid]')).toBeVisible()
    // The grid's blank padding, not a tile: its own context menu covers it.
    await h.page.locator('[data-dock-grid]').click({ button: 'right', position: { x: 4, y: 4 } })
    const item_ = h.page.getByRole('menuitem', { name: 'Open media library…' })
    await expect(item_).toBeVisible()
    await item_.click()

    await expect.poll(() => storeState<string | null>(h.page, 'mediaModal')).toBe('library')
    await expect(h.page.getByPlaceholder('Search the media library')).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect.poll(() => storeState<string | null>(h.page, 'mediaModal')).toBeNull()
  })
})

/* ======================================================================== */
/*  8. The Add Media dialog warns instead of inventing a "Media" item       */
/* ======================================================================== */

test.describe('Add Media with nothing open on the deck', () => {
  test('warns instead of making a throwaway "Media" item', async () => {
    const asset = (await invoke<MediaAsset[]>(h.page, 'media:import', [pngFile('127-guard.png')]))[0]
    await goTo(h.page, 'service')
    await setActiveItem(null)
    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ mediaModal: 'media' }))

    const dialog = h.page.getByRole('dialog', { name: 'Add media' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Media library' }).click()
    await dialog.getByRole('button', { name: new RegExp(asset.name) }).click()
    await dialog.getByRole('button', { name: 'Add' }).click()

    await expect(toast('Open a service item first.')).toBeVisible()
    const items = await storeState<ServiceItem[]>(h.page, 'items')
    expect(items.some((i) => i.name === 'Media'), 'a throwaway "Media" item was created').toBe(false)
    expect(await storeState<string | null>(h.page, 'activeItemId')).toBeNull()
  })
})

/* ======================================================================== */
/*  9. Program panel: the output picker and Edit scripture theme            */
/* ======================================================================== */

test.describe('program panel', () => {
  test('the output picker falls back to "All outputs" when the output it names disappears', async () => {
    await goTo(h.page, 'service')
    const extra = await invoke<{ id: string; name: string }>(
      h.page,
      'program:addOutput',
      '127 Vanishing Output',
      null,
      { windowed: true }
    )
    await h.page.getByTitle('Output to preview').click()
    await h.page.getByRole('menuitemcheckbox', { name: new RegExp(extra.name) }).click()
    await expect(h.page.getByTitle('Output to preview')).toContainText(extra.name)

    await invoke(h.page, 'program:removeOutput', extra.id)
    await expect.poll(() => storeState<string>(h.page, 'programWatching')).toBe('all')
    await expect(h.page.getByTitle('Output to preview')).toContainText('All outputs')
  })

  test('"Edit scripture theme" opens the theme editor on the theme of the output being previewed', async () => {
    await goTo(h.page, 'service')
    // A scripture theme of the church's own for the second screen; the first keeps the one that ships.
    const snap = await invoke<{ themes: Array<Record<string, unknown> & { id: string }> }>(h.page, 'library:snapshot')
    const shipped = snap.themes.find((t) => t.id === 'layout-scripture')!
    const own = { ...shipped, id: '127-own-scripture', name: '127 Own scripture', system: false, createdAt: Date.now(), updatedAt: Date.now() }
    await invoke(h.page, 'library:saveTheme', own)
    await expect
      .poll(() => storeState<Array<{ id: string }>>(h.page, 'themes').then((t) => t.some((x) => x.id === own.id)))
      .toBe(true)

    const outputs = await invoke<Array<{ id: string; name: string }>>(h.page, 'program:outputs')
    const a = outputs[0]
    await invoke(h.page, 'program:updateOutput', a.id, { scriptureLayoutId: shipped.id })
    const b = await invoke<{ id: string; name: string }>(h.page, 'program:addOutput', '127 Theme B', null, {
      windowed: true
    })
    await invoke(h.page, 'program:updateOutput', b.id, { scriptureLayoutId: own.id })

    const editFor = async (output: { name: string }): Promise<void> => {
      await h.page.getByTitle('Output to preview').click()
      // The row's accessible name also carries its monitor hint ("Auto",
      // "Display 1"...), so only the start of the name is matched.
      await h.page.getByRole('menuitemcheckbox', { name: new RegExp(`^${output.name}`) }).click()
      await h.page.locator('[data-program-preview]').click({ button: 'right' })
      await h.page.getByRole('menuitem', { name: 'Edit scripture theme' }).click()
      await expect.poll(() => storeState<boolean>(h.page, 'editorOpen')).toBe(true)
    }
    const close = (): Promise<void> => h.page.evaluate(() => window.__STORE__.getState().closeOverlays())

    await editFor(a)
    await expect.poll(() => storeState<string | null>(h.page, 'editorThemeId')).toBe(shipped.id)
    await close()

    await editFor(b)
    await expect.poll(() => storeState<string | null>(h.page, 'editorThemeId')).toBe(own.id)
    await close()

    await invoke(h.page, 'program:removeOutput', b.id)
    await invoke(h.page, 'library:deleteTheme', own.id)
  })
})
