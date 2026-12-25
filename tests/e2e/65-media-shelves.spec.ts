/**
 * What "All media" means, and what a stock tile does when you click it.
 *
 * All media was the null-folder bucket — an ordinary shelf wearing the name of
 * the whole library — so filing a picture onto a shelf took it *out* of the one
 * place an operator could rely on to hold everything. Its own tooltip claimed
 * "Everything, filed or not" while the filter disagreed.
 *
 * And a stock tile is drawn like every other tile in this dock, all of which
 * put what you click straight on the screen. It does not: it fetches a file.
 * Nothing said so, and the file it fetched was filed onto whichever shelf
 * happened to be open behind the search.
 *
 * And a PowerPoint deck's pictures are not media. A deck of forty slides is
 * forty pictures, filed on a "PowerPoint/<deck>" shelf, and they buried the
 * backgrounds a church keeps here. They are kept for the slides and listed
 * nowhere a person browses.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { writePictureDeck } from './pptx-fixture'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Folder, MediaAsset } from '../../src/shared/types'

let h: Harness

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** A distinct file per call: the importer dedupes on content. */
const fixture = (tag: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-shelf-'))
  const file = join(dir, `${tag}.png`)
  writeFileSync(file, Buffer.concat([PNG, Buffer.from(tag)]))
  return file
}

const media = (): Promise<MediaAsset[]> => storeState<MediaAsset[]>(h.page, 'media')

/** The tiles the dock is painting right now. */
const tiles = (): Promise<string[]> =>
  h.page.evaluate(() =>
    Array.from(document.querySelectorAll('[class*="dockCell"]')).map((el) =>
      ((el.querySelector('[class*="dockName"]') as HTMLElement | null)?.innerText ?? '').trim()
    )
  )

/** Clicks a shelf chip in the dock strip by its label. */
const openShelf = async (label: string): Promise<void> => {
  await h.page.locator(`[class*="shelf"]:not([class*="shelfCount"])`, { hasText: label }).first().click()
  await h.page.waitForTimeout(300)
}

test.beforeAll(async () => {
  // Decks are built from the file here: quick, and the same everywhere, PowerPoint or not.
  h = await launch({ env: { AUTOSERMON_NO_POWERPOINT: '1' } })
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})

test.afterAll(async () => {
  await h?.close()
})

test('All media holds everything, including what has been filed on a shelf', async () => {
  const [loose] = await invoke<MediaAsset[]>(h.page, 'media:import', [fixture('unfiled-one')])
  const [filed] = await invoke<MediaAsset[]>(h.page, 'media:import', [fixture('filed-one')])
  expect(loose && filed, 'the fixtures did not import').toBeTruthy()

  const shelf: Folder = { id: 'shelf-a', name: 'Backgrounds', parentId: null }
  await invoke(h.page, 'media:saveFolder', shelf)
  await invoke(h.page, 'media:update', filed.id, { folderId: shelf.id })
  await h.page.waitForTimeout(600)

  const all = await media()
  expect(all.find((a) => a.id === filed.id)?.folderId, 'the fixture was not filed').toBe(shelf.id)

  await openShelf('All media')
  const shown = await tiles()
  expect(shown.length, 'All media is empty').toBeGreaterThan(0)
  expect(
    shown.some((n) => n.includes('filed-one')),
    `a filed file must still appear in All media — saw ${JSON.stringify(shown)}`
  ).toBe(true)
  expect(
    shown.some((n) => n.includes('unfiled-one')),
    'an unfiled file must appear in All media'
  ).toBe(true)
})

test('a shelf still shows only what is filed on it', async () => {
  await openShelf('Backgrounds')
  const shown = await tiles()
  expect(shown.some((n) => n.includes('filed-one')), 'the shelf lost its own file').toBe(true)
  expect(
    shown.some((n) => n.includes('unfiled-one')),
    'a shelf must not show files that are not on it'
  ).toBe(false)
})

test('the All media count is the whole library, not the leftovers', async () => {
  const expected = (await media()).filter((a) => a.kind !== 'audio' && !a.internal).length
  const shown = await h.page
    .locator('[class*="shelf"]', { hasText: 'All media' })
    .first()
    .locator('[class*="shelfCount"]')
    .innerText()
  expect(Number(shown.trim()), 'the count on All media disagrees with the library').toBe(expected)
})

test('a stock download is filed nowhere, so it lands in All media', async () => {
  /*
   * Driven through the handler with an explicit folder of null, which is what
   * the shelf now passes however the operator got there. Before this it passed
   * whichever shelf was open behind the search, and a download went missing
   * onto it.
   */
  const results = await invoke<Array<Record<string, unknown>>>(h.page, 'stock:search', 'image', 'sunrise').catch(
    () => [] as Array<Record<string, unknown>>
  )
  test.skip(results.length === 0, 'Wikimedia Commons is not reachable from here')

  const saved = await invoke<{ ok: boolean; id?: string; error?: string }>(
    h.page,
    'stock:save',
    results[0],
    null
  )
  test.skip(!saved.ok && /reach|timed out|answered/i.test(saved.error ?? ''), 'the download did not finish')
  expect(saved.ok, saved.error ?? '').toBe(true)

  await expect
    .poll(async () => (await media()).find((a) => a.id === saved.id)?.folderId ?? null, { timeout: 15_000 })
    .toBeNull()

  await openShelf('All media')
  const shown = await tiles()
  expect(shown.length, 'the download is not in All media').toBeGreaterThan(0)
})

test('a stock tile says it downloads, rather than looking like every other tile', async () => {
  const results = await invoke<unknown[]>(h.page, 'stock:search', 'image', 'sunrise').catch(() => [])
  test.skip(results.length === 0, 'Wikimedia Commons is not reachable from here')

  await h.page.locator('[class*="shelf"]', { hasText: 'Stock' }).first().click()
  await h.page.waitForTimeout(300)
  // Type into the shelf's own search and submit it, as the operator would.
  await h.page.fill('input[aria-label="Search stock media"]', 'sunrise')
  await h.page.press('input[aria-label="Search stock media"]', 'Enter')
  // Commons can answer the search above and refuse this one (see 56-stock-shelf).
  const again = h.page.locator('[data-stock-grid] button', { hasText: 'Try again' })
  await expect(h.page.locator('[class*="stockGet"]').first().or(again)).toBeVisible({ timeout: 25_000 })
  test.skip(await again.isVisible(), 'Wikimedia Commons is not reachable from here')

  // The badge is the affordance; the tooltip has to agree with it.
  const hint = await h.page.locator('[class*="dockCell"]').first().getAttribute('title')
  expect(hint?.toLowerCase() ?? '', 'a stock tile must say it downloads').toContain('download')
  expect(hint?.toLowerCase() ?? '', 'a stock tile must not imply it goes to the screen').not.toContain(
    'go live'
  )
})

/* ------------------------------------------------------------ PowerPoint */

test.describe('a PowerPoint deck’s pictures', () => {
  let deckFile = ''
  let deck: ReturnType<typeof writePictureDeck>
  let pictures: string[] = []

  test.beforeAll(async () => {
    deckFile = join(mkdtempSync(join(tmpdir(), 'autosermon-deck-')), '65-announcements.pptx')
    deck = writePictureDeck(deckFile, 'Faith that moves mountains is faith that speaks to them')
  })

  test('are kept for the slides, and listed nowhere a person browses', async () => {
    const before = await invoke<MediaAsset[]>(h.page, 'media:list')
    const result = await invoke<{ ok: boolean; created: { items: string[] }; error?: string }>(h.page, 'doc:import', [
      deckFile
    ])
    expect(result.error ?? null).toBeNull()
    expect(result.created.items).toHaveLength(1)

    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const item = snap.items.find((i) => i.id === result.created.items[0])!
    const used = new Set<string>()
    for (const sl of item.slides) {
      if (sl.background.assetId) used.add(sl.background.assetId)
      for (const l of sl.layers) if ((l.kind === 'image' || l.kind === 'video') && l.assetId) used.add(l.assetId)
    }
    pictures = [...used]
    expect(pictures, 'the deck did not keep its background and its picture').toHaveLength(2)

    // Kept: the slides are drawn from them, and a backup carries them.
    const kept = snap.media.filter((a) => used.has(a.id))
    expect(kept.map((a) => a.internal)).toEqual([true, true])
    // No PowerPoint shelf, and nothing in the list a person browses.
    expect(snap.mediaFolders.map((f) => f.name)).not.toContain('PowerPoint')
    expect(snap.mediaFolders.map((f) => f.name)).not.toContain('65-announcements')
    const listed = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(listed.filter((a) => used.has(a.id)), 'media:list offered a deck’s picture').toEqual([])
    expect(listed.length).toBe(before.length)

    // The dock: not in All media, and not in its count.
    await goTo(h.page, 'service')
    await openShelf('All media')
    await expect.poll(async () => (await tiles()).length).toBeGreaterThan(0)
    expect((await tiles()).filter((n) => n.includes('65-announcements'))).toEqual([])
    for (const id of pictures) await expect(h.page.locator(`[data-media-dock] [data-asset-id="${id}"]`)).toHaveCount(0)
    const count = await h.page
      .locator('[class*="shelf"]', { hasText: 'All media' })
      .first()
      .locator('[class*="shelfCount"]')
      .innerText()
    expect(Number(count.trim()), 'the All media count takes in a deck’s pictures').toBe(
      listed.filter((a) => a.kind !== 'audio').length
    )
    await expect(h.page.locator('[class*="shelf"]', { hasText: 'PowerPoint' })).toHaveCount(0)

    // The media window's library.
    await h.page.evaluate(() =>
      (window as unknown as { __STORE__: { getState: () => { setOverlay: (o: object) => void } } }).__STORE__
        .getState()
        .setOverlay({ mediaModal: 'media' })
    )
    await h.page.getByRole('button', { name: /^Media library/ }).click()
    const windowTiles = h.page.locator('[role="dialog"] [class*="mediaCell"]')
    await expect.poll(async () => windowTiles.count()).toBeGreaterThan(0)
    const titles = await windowTiles.evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? ''))
    expect(titles.filter((t) => t.startsWith('65-announcements')), 'the media window lists a deck’s picture').toEqual([])
    await h.page.keyboard.press('Escape')
  })

  test('join the dock when a person adds the same picture themselves', async () => {
    const own = join(mkdtempSync(join(tmpdir(), 'autosermon-flyer-')), '65-flyer.png')
    writeFileSync(own, deck.picture)
    const [added] = await invoke<MediaAsset[]>(h.page, 'media:import', [own])
    expect(pictures, 'the flyer is not one of the deck’s pictures').toContain(added.id)
    expect(added.internal).toBeFalsy()
    expect(added.name, 'it kept the importer’s name for the picture').toBe('65-flyer.png')
    expect((await invoke<MediaAsset[]>(h.page, 'media:list')).some((a) => a.id === added.id)).toBe(true)
    await expect(h.page.locator(`[data-media-dock] [data-asset-id="${added.id}"]`)).toBeVisible({ timeout: 8000 })
  })

  test('an import from before leaves the dock, and its PowerPoint shelves go, when the app next opens', async () => {
    /*
     * The index as the importer before 30 Sep left it: the deck's pictures as
     * ordinary media, on a "PowerPoint/<deck>" shelf. Written into this
     * profile's own media.json, then the app is opened on it again.
     */
    const profile = h.userData
    const info = await invoke<{ paths: { media: string } }>(h.page, 'app:info')
    // The flyer the person added, filed on a shelf of their own: that is a picture someone chose to keep.
    const flyer = (await invoke<MediaAsset[]>(h.page, 'media:list')).find((a) => a.name === '65-flyer.png')!
    await invoke(h.page, 'media:move', [flyer.id], 'shelf-a')
    const indexFile = join(info.paths.media, 'media.json')
    await h.app.close()

    const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { version: number; assets: MediaAsset[]; folders: Folder[] }
    const old = index.assets.filter((a) => a.internal).map((a) => a.id)
    expect(old.length, 'the deck left no picture of its own to migrate').toBeGreaterThan(0)
    index.version = 1
    index.folders.push(
      { id: '65-old-ppt', name: 'PowerPoint', parentId: null },
      { id: '65-old-deck', name: '65-announcements', parentId: '65-old-ppt' }
    )
    for (const a of index.assets) {
      if (!a.internal) continue
      delete a.internal
      a.folderId = '65-old-deck'
    }
    writeFileSync(indexFile, JSON.stringify(index))

    h = await launch({ userData: profile, env: { AUTOSERMON_NO_POWERPOINT: '1' } })
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    for (const id of old) {
      expect(snap.media.find((a) => a.id === id), 'the migration lost a picture the slides use').toMatchObject({
        internal: true,
        folderId: null
      })
    }
    expect(snap.mediaFolders.map((f) => f.name), 'the emptied PowerPoint shelves are still there').not.toContain('PowerPoint')
    expect(snap.mediaFolders.map((f) => f.name)).not.toContain('65-announcements')
    expect(snap.mediaFolders.map((f) => f.name), 'a shelf of the church’s own went with them').toContain('Backgrounds')
    const listed = await invoke<MediaAsset[]>(h.page, 'media:list')
    expect(listed.filter((a) => old.includes(a.id))).toEqual([])
    expect(listed.find((a) => a.id === flyer.id)?.folderId, 'the flyer a person filed left the dock too').toBe('shelf-a')
    expect((JSON.parse(readFileSync(indexFile, 'utf8')) as { version: number }).version, 'the migration would run again').toBe(3)

    await goTo(h.page, 'service')
    await expect(h.page.locator('[data-media-dock] [class*="shelf"]', { hasText: 'PowerPoint' })).toHaveCount(0)
  })
})
