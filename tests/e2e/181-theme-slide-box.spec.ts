/**
 * A theme's slide box (Slides fit inside), 21 Dec.
 *
 * - In the theme editor, a layer other than a text box can be made the
 *   theme's slide box. A theme has one at a time, and it is saved with the
 *   theme.
 * - On a screen in that theme, a slide's own full-screen picture is drawn
 *   scaled to fit inside the box, not across the screen behind it.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { saveNow } from './saving'
import type { Layer, MediaAsset, Output, ServiceItem, Theme } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
let audience: Output
const files = mkdtempSync(join(tmpdir(), 'autosermon-181-'))
const BOX = '181-box'
const OTHER = '181-other'

type Store = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      void (window as unknown as Store).__STORE__.getState()[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )
const screen = (): Page | undefined => h.app.windows().find((w) => w.url().includes(`projection.html?output=${encodeURIComponent(audience.id)}`))
const savedTheme = async (id: string): Promise<Theme | undefined> =>
  (await invoke<Record<string, Theme[]>>(h.page, 'library:parts', ['themes'], null)).themes.find((t) => t.id === id)
const boxed = (t: Theme | undefined): string[] => (t?.layers ?? []).filter((l) => l.slideBox).map((l) => l.id)

const shape = (id: string, name: string, rect: Layer['rect']): Layer =>
  ({ id, name, kind: 'shape', shape: 'rounded', fill: '#101828', stroke: { width: 4, color: '#d0102a' }, radius: 18, rect, rotation: 0, opacity: 1, visible: true, locked: false }) as Layer

test.beforeAll(async () => {
  h = await launch()
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  audience = outputs.find((o) => o.role !== 'stage')!
  for (const o of outputs) if (o.id !== audience.id) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  audience = await invoke<Output>(h.page, 'program:updateOutput', audience.id, { enabled: true, windowed: true })
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('the theme editor makes one layer the slide box', async () => {
  const base = (await storeState<Theme[]>(h.page, 'themes'))[0]
  const theme = await invoke<Theme>(h.page, 'library:saveTheme', {
    ...base,
    id: 'theme-181',
    name: '181 Beside',
    system: undefined,
    layers: [shape(BOX, 'Box', { x: 64, y: 208, w: 1184, h: 666 }), shape(OTHER, 'Camera frame', { x: 1280, y: 208, w: 576, h: 666 })]
  })
  await store('openThemeEditor', theme.id)
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(editor.locator('header')).toContainText('181 Beside')
  const fit = editor.getByRole('checkbox', { name: 'Slides fit inside' })

  await editor.locator(`[data-editor-layer="${BOX}"]`).click()
  await fit.check()
  // Another layer made the box: the first one is not any more.
  await editor.locator(`[data-editor-layer="${OTHER}"]`).click()
  await expect(fit).not.toBeChecked()
  await fit.check()
  await editor.locator(`[data-editor-layer="${BOX}"]`).click()
  await expect(fit).not.toBeChecked()
  await fit.check()
  await saveNow(h.page)
  await expect.poll(async () => boxed(await savedTheme(theme.id))).toEqual([BOX])
  await store('closeOverlays')
})

test('a slide’s full-screen picture is drawn inside the box on a screen in that theme', async () => {
  // A small picture, stretched across the slide as a deck's full-screen picture is.
  const png = join(files, 'Full screen.png')
  writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'))
  const [asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [png], { forSlides: true })
  const now = Date.now()
  const picture = { id: '181-picture', name: 'Picture', kind: 'image', assetId: asset.id, fit: 'cover', rect: { x: 0, y: 0, w: 1920, h: 1080 }, rotation: 0, opacity: 1, visible: true, locked: false } as Layer
  const item = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: 'item-181',
    title: '181 Deck',
    kind: 'presentation',
    slides: [{ id: '181-slide', label: '', background: { type: 'color', value: '#000000' }, layers: [picture] }],
    createdAt: now,
    updatedAt: now
  })
  await invoke(h.page, 'program:updateOutput', audience.id, { themeId: 'theme-181' })
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
  await expect.poll(() => Boolean(screen()), { timeout: 15_000 }).toBe(true)

  const rects = (): Promise<{ box: DOMRect; picture: DOMRect } | null> =>
    screen()!
      .evaluate(([b, p]) => {
        const last = (sel: string): Element | null => Array.from(document.querySelectorAll(sel)).at(-1) ?? null
        const box = last(`[data-slide-layer$="${b}"]`)
        const pic = last(`[data-slide-layer="${p}"]`)
        if (!box || !pic) return null
        const r = (e: Element): DOMRect => e.getBoundingClientRect().toJSON() as DOMRect
        return { box: r(box), picture: r(pic) }
      }, [BOX, '181-picture'] as const)
      .catch(() => null)
  await expect.poll(async () => (await rects()) !== null, { timeout: 15_000 }).toBe(true)
  const { box, picture: pic } = (await rects())!
  // Inside the box's stroke, as large as fits: the slide is 16:9, the box's inside a little wider.
  expect(pic.left).toBeGreaterThanOrEqual(box.left)
  expect(pic.top).toBeGreaterThanOrEqual(box.top)
  expect(pic.right).toBeLessThanOrEqual(box.right + 0.5)
  expect(pic.bottom).toBeLessThanOrEqual(box.bottom + 0.5)
  expect(pic.height / box.height).toBeCloseTo(658 / 666, 1)
  expect(pic.width / box.width).toBeCloseTo((658 * (1920 / 1080)) / 1184, 1)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:updateOutput', audience.id, { themeId: null })
})
