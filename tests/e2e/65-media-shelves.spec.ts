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
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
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
  h = await launch()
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
  const expected = (await media()).filter((a) => a.kind !== 'audio').length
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
  await expect(h.page.locator('[class*="stockGet"]').first()).toBeVisible({ timeout: 25_000 })

  // The badge is the affordance; the tooltip has to agree with it.
  const hint = await h.page.locator('[class*="dockCell"]').first().getAttribute('title')
  expect(hint?.toLowerCase() ?? '', 'a stock tile must say it downloads').toContain('download')
  expect(hint?.toLowerCase() ?? '', 'a stock tile must not imply it goes to the screen').not.toContain(
    'go live'
  )
})
