/**
 * The Stock shelf: media a church can use before it has built a library.
 *
 * Wikimedia Commons is the source because it is the only one that works with
 * no API key — and AutoSermon is a distributed desktop binary, so a key inside
 * it is public the day it ships. Openverse has no video endpoint at all and a
 * 200-request daily ceiling; Pexels, Pixabay and Unsplash are all key-gated.
 *
 * The network tests skip themselves when Commons cannot be reached, because a
 * failing network is not a failing app.
 */
import { expect, test } from '@playwright/test'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import type { StockResult } from '../../src/shared/ipc'
import type { MediaAsset } from '../../src/shared/types'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
  await h.page.waitForTimeout(400)
})
test.afterAll(async () => {
  await h?.close()
})

const search = (kind: 'image' | 'video', q: string): Promise<StockResult[] | null> =>
  invoke<StockResult[]>(h.page, 'stock:search', kind, q).catch(() => null)

test('the shelf is in the dock beside the operator’s own', async () => {
  const stock = h.page.locator('[data-media-dock] button:has-text("Stock")')
  await expect(stock, 'the Stock shelf is not in the dock').toBeVisible()

  await stock.click()
  await h.page.waitForTimeout(300)
  await expect(h.page.locator('input[aria-label="Search stock media"]')).toBeVisible()
  await expect(h.page.locator('[data-media-dock] button:has-text("Stills")')).toBeVisible()
  await expect(h.page.locator('[data-media-dock] button:has-text("Motion")')).toBeVisible()
})

test('an empty query costs nothing and reaches no network', async () => {
  expect(await search('image', '   '), 'a blank search should not be a request').toEqual([])
})

test('a still search returns results the grid can actually paint', async () => {
  const found = await search('image', 'clouds')
  test.skip(found === null, 'Wikimedia Commons is not reachable from here')
  expect(found!.length, 'no results for a word Commons certainly has').toBeGreaterThan(0)

  const first = found![0]
  expect(first.id, 'a result needs an id to be saved by').toBeTruthy()
  expect(first.title.trim(), 'a result with no title is not browsable').toBeTruthy()
  /*
   * The renderer's CSP has no https in img-src, so a remote URL would paint
   * nothing at all. Thumbnails have to arrive as data URIs.
   */
  expect(first.thumb, 'the thumbnail must be inline, not a URL the CSP forbids').toMatch(/^data:image\//)
  expect(first.pageUrl, 'an operator has to be able to check the source themselves').toContain('commons')
})

test('author and licence come back as plain text, not the HTML Commons stores', async () => {
  const found = await search('image', 'stained glass')
  test.skip(found === null || found.length === 0, 'Wikimedia Commons is not reachable from here')

  for (const r of found!.slice(0, 10)) {
    expect(r.author, `author for ${r.id} still contains markup`).not.toMatch(/[<>]/)
    expect(r.licence, `licence for ${r.id} still contains markup`).not.toMatch(/[<>]/)
  }
})

test('motion results are clips, not documentaries', async () => {
  const found = await search('video', 'clouds')
  test.skip(found === null, 'Wikimedia Commons is not reachable from here')
  test.skip(found!.length === 0, 'Commons returned no video for this query today')

  for (const r of found!) {
    expect(r.kind).toBe('video')
    if (r.duration !== undefined) {
      expect(r.duration, `${r.id} is ${Math.round(r.duration)}s — too long to be a background`).toBeLessThanOrEqual(300)
    }
  }
})

test('saving one puts a real file in the library, with the credit attached', async () => {
  const found = await search('image', 'sunrise')
  test.skip(found === null || found.length === 0, 'Wikimedia Commons is not reachable from here')

  const before = (await storeState<MediaAsset[]>(h.page, 'media')).length
  const res = await invoke<{ ok: boolean; id?: string; error?: string }>(
    h.page,
    'stock:save',
    found![0],
    null
  )
  test.skip(!res.ok && /reach|timed out|answered/i.test(res.error ?? ''), 'the download did not complete here')
  expect(res.error ?? '').toBe('')
  expect(res.ok).toBe(true)

  await expect.poll(async () => (await storeState<MediaAsset[]>(h.page, 'media')).length, { timeout: 15_000 })
    .toBeGreaterThan(before)

  const saved = (await storeState<MediaAsset[]>(h.page, 'media')).find((a) => a.id === res.id)
  expect(saved, 'the saved file is not in the library').toBeDefined()
  expect(saved!.file, 'a saved stock file must be a real file on disk like any other').toBeTruthy()
  /*
   * Most Commons licences require attribution, and an operator who saved a
   * picture six months ago cannot be expected to remember where it came from.
   */
  expect(saved!.credit, 'the credit was not stored with the file').toContain('Wikimedia Commons')
})

test('an unreachable source is reported as a sentence, not a crash', async () => {
  // Nothing to assert against a working network beyond this: the handler
  // converts every failure into a readable message rather than a stack.
  const message = await h.page.evaluate(async () => {
    const api = (window as unknown as {
      autosermon: Record<string, (...a: unknown[]) => Promise<unknown>>
    }).autosermon
    try {
      await api['stock:search']('image', 'x'.repeat(4000))
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  })
  if (message) {
    expect(message, 'a failure must read as something an operator can act on').not.toMatch(/undefined|\[object/i)
  }
})

test('the shelf fits the dock instead of scrolling it sideways', async () => {
  /*
   * Stock titles are long — "Sydney Opera House - Dec 2008" and worse — and
   * they ran straight across the tile beside them. The search bar refused to
   * shrink too, so the whole dock panned sideways at any normal width.
   */
  await h.app.evaluate(async ({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1180, 700)
  })
  await h.page.waitForTimeout(300)
  await h.page.locator('[data-media-dock] button:has-text("Stock")').click()
  await h.page.waitForTimeout(300)

  const found = await search('image', 'light')
  test.skip(found === null || found.length === 0, 'Wikimedia Commons is not reachable from here')

  await h.page.fill('input[aria-label="Search stock media"]', 'light')
  await h.page.click('[data-media-dock] button:has-text("Search")')
  // Commons can answer the search above and refuse this one: it counts what an address asks, and GitHub's machines share theirs.
  const again = h.page.locator('[data-media-dock] button:has-text("Try again")')
  await expect(h.page.locator('[data-media-dock] [class*="dockCell"]').first().or(again)).toBeVisible({ timeout: 20_000 })
  test.skip(await again.isVisible(), 'Wikimedia Commons is not reachable from here')

  const bad = await h.page.evaluate(() => {
    const dock = document.querySelector('[data-media-dock]') as HTMLElement | null
    if (!dock) return { pan: 0, overflowing: [] as string[] }
    const grid = dock.querySelector('[class*="dockGrid"]') as HTMLElement | null
    const pan = grid ? grid.scrollWidth - grid.clientWidth : 0

    // Any label wider than the tile it belongs to is a label lying across its
    // neighbour.
    const overflowing: string[] = []
    for (const cell of Array.from(dock.querySelectorAll('[class*="dockCell"]'))) {
      const box = cell.getBoundingClientRect()
      for (const label of Array.from(cell.querySelectorAll('span'))) {
        const r = label.getBoundingClientRect()
        if (r.width > box.width + 1) overflowing.push((label.textContent ?? '').slice(0, 40))
      }
    }
    return { pan, overflowing: overflowing.slice(0, 6) }
  })

  expect(bad.pan, 'the stock grid pans sideways').toBeLessThanOrEqual(1)
  expect(bad.overflowing, 'these labels spill across the tile beside them').toEqual([])
})
