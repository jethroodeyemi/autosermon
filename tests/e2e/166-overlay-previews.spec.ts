/**
 * The overlays' long lists stay light, and nothing is lost by it.
 *
 * The Media window's library grid put every file in the page, and a video
 * with no poster yet opened a player per tile; above 150 files it now holds
 * only the rows near the view, as the media dock does. Import text drew
 * every thumbnail again after each pause in the typing; a new split now keeps
 * the thumbnails of slides it did not change. The command palette's preview
 * follows the highlight a step behind, and its buttons act on what it shows.
 */
import { expect, test, type Locator } from '@playwright/test'
import { makeId } from '../../src/shared/defaults'
import type { MediaAsset } from '../../src/shared/types'
import { goTo, launch, type Harness } from './helpers'

let h: Harness

test.describe.configure({ mode: 'serial', timeout: 2 * 60_000 })

/** A one-pixel PNG, for thumbnails that need no poster from the main process. */
const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const COUNT = 450
const name = (i: number): string => `166 made-up picture ${String(i).padStart(3, '0')}`
const fakes: MediaAsset[] = Array.from({ length: COUNT }, (_, i) => ({
  id: `166-fake-${makeId()}`,
  name: name(i),
  kind: 'image',
  file: `166-fake-${i}.png`,
  mime: 'image/png',
  size: 1000 + i,
  thumb: DOT,
  tags: [],
  createdAt: Date.now() - i
}))

const setStore = (patch: Record<string, unknown>): Promise<void> =>
  h.page.evaluate((p) => (window as unknown as { __STORE__: { setState: (x: object) => void } }).__STORE__.setState(p), patch)
const callStore = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(
    ([f, a]) => {
      const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...x: unknown[]) => unknown> } }).__STORE__.getState()
      return st[f as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

test.beforeAll(async () => {
  h = await launch()
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test.describe('the Media window with a long library', () => {
  const modal = (): Locator => h.page.getByRole('dialog', { name: 'Add media' })
  const grid = (): Locator => modal().locator('[class*="mediaGrid"]')
  const tile = (i: number): Locator => modal().locator(`button[title^="${name(i)} ·"]`)

  test.beforeAll(async () => {
    // Files the window lists, without 450 imports: the store's media, as a library refresh leaves it.
    await setStore({ media: fakes })
    await callStore('setOverlay', { mediaModal: 'library' })
    await expect(modal()).toBeVisible()
  })

  test.afterAll(async () => {
    await callStore('closeOverlays')
    await callStore('refreshLibrary', ['media'])
  })

  test('holds only the rows near the view, and the first files are there at once', async () => {
    await expect(tile(0)).toBeVisible()
    const drawn = await modal().locator('[data-media-at]').count()
    expect(drawn, 'every file was put in the page').toBeLessThan(80)
    expect(drawn).toBeGreaterThan(5)
  })

  test('scrolled to the end, the last file is there, at the end of the grid', async () => {
    await grid().evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(tile(COUNT - 1)).toBeVisible()
    const gap = await grid().evaluate((el) => {
      const last = el.querySelector('[data-media-at]:last-of-type') as HTMLElement
      return Math.abs(el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom)
    })
    // The spacers stand for the rows not drawn exactly, so the last row ends where the grid does.
    expect(gap, 'the spacers drift from the rows they stand for').toBeLessThan(12)
    await expect(tile(0)).toHaveCount(0)
  })

  test('the tile with the keyboard scrolled away leaves the keyboard in the window', async () => {
    await grid().evaluate((el) => {
      el.scrollTop = 0
    })
    await tile(1).click()
    await expect(tile(1)).toHaveAttribute('aria-pressed', 'true')
    await grid().evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    await expect(tile(COUNT - 1)).toBeVisible()
    await expect(tile(1)).toHaveCount(0)
    const inDialog = await h.page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
    expect(inDialog, 'the keyboard fell to the page when its tile left').toBe(true)
    // Picked, though out of the page: Add still takes it.
    await expect(modal().getByRole('button', { name: 'Add', exact: true })).toBeEnabled()
  })

  test('a search finds a file far down, and starts at the top of what it found', async () => {
    await modal().getByLabel('Search the media library').fill('picture 437')
    await expect(tile(437)).toBeVisible()
    await expect(modal().locator('[data-media-at]')).toHaveCount(1)
    expect(await grid().evaluate((el) => el.scrollTop)).toBe(0)
    await modal().getByLabel('Search the media library').fill('')
    await expect(tile(0)).toBeVisible()
  })
})

test.describe('Import text', () => {
  const dialog = (): Locator => h.page.getByRole('dialog', { name: 'Import text' })
  const thumbs = (): Locator => dialog().locator('[data-fit-root] > [data-fit-cell]')
  const paragraphs = (changed?: number): string =>
    Array.from({ length: 40 }, (_, i) => (i === changed ? `paragraph ${i + 1} of the made-up notes, changed` : `paragraph ${i + 1} of the made-up notes`)).join('\n\n')

  test.afterAll(async () => {
    await callStore('closeOverlays')
  })

  test('a new split keeps the thumbnails of the slides it did not change', async () => {
    await callStore('setOverlay', { quickImportOpen: true })
    await expect(dialog()).toBeVisible()
    const box = dialog().getByLabel('Text to import')
    // Notes, not lyrics: a paragraph a slide.
    await box.fill(paragraphs())
    await expect(dialog().getByText('40 slides ready')).toBeVisible({ timeout: 5000 })
    await expect(thumbs()).toHaveCount(40)
    await expect(thumbs().nth(2)).toContainText('paragraph 3 of the made-up notes')

    // Marked, so a thumbnail mounted again is told apart from one kept.
    await thumbs().evaluateAll((els) => els.forEach((el, i) => el.setAttribute('data-test-was', String(i))))
    await box.fill(paragraphs(2))
    await expect(thumbs().nth(2)).toContainText('changed', { timeout: 5000 })
    await expect(thumbs()).toHaveCount(40)
    const was = await thumbs().evaluateAll((els) => els.map((el) => el.getAttribute('data-test-was')))
    expect(was[0], 'an unchanged slide was drawn again from nothing').toBe('0')
    expect(was[1]).toBe('1')
    expect(was[2], 'the changed slide kept its old thumbnail').toBeNull()
    expect(was[39]).toBe('39')

    // Numbered in order however the thumbnails were kept.
    await expect(thumbs().nth(39)).toContainText('40')
  })
})
