/**
 * The slide editor's rail on a long deck, and the Scripture theme editor's
 * regions as they are dragged.
 *
 * A deck of three hundred slides opened at slide 200: the rail opens with
 * that slide in view and marked, follows the arrow keys as they walk the
 * deck, and draws only the rows near the view (the rest hold frames of the
 * same size, so all three hundred rows are there to count, click and drag).
 * An edit redraws its own thumbnail; a countdown ticks in the thumbnail of
 * the slide that draws it.
 *
 * In the theme editor a region fits its words again when what they are drawn
 * with changes, and not on every frame of a drag of another region.
 *
 * Everything this spec writes carries the prefix 163.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { Layer, ServiceItem, Slide, TimerState } from '../../src/shared/types'

let h: Harness

const P = '163'
const ITEM = `${P}-item`
const COUNT = 300
/** The slide the editor is opened on, and the one beside it that draws the countdown. */
const AT = 200
const TIMED = AT + 1

const words = (i: number): Layer => ({
  id: `${P}-w${i}`,
  kind: 'text',
  name: 'Text',
  rect: { x: 160, y: 300, w: 1600, h: 480 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  // Far too long for the box at its size, so the thumbnail shows whether it was fitted.
  text: Array.from({ length: 6 }, () => `${P} made-up line ${i + 1} for the long deck`).join(' '),
  style: defaultTextStyle({ fontSize: 160, autofit: 'shrink' }),
  highlights: [],
  linkedKey: null
})

const countdown = (): Layer =>
  ({
    id: `${P}-timer`,
    kind: 'timer',
    name: 'Timer',
    rect: { x: 360, y: 700, w: 1200, h: 300 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    format: 'ms',
    showSessionName: false,
    hideWhenInactive: false,
    onEnd: 'zero',
    onOverrun: 'color',
    style: defaultTextStyle({ fontFamily: 'Geist Mono', fontSize: 220 })
  }) as Layer

const seedItem = (): ServiceItem => {
  const now = Date.now()
  const slides: Slide[] = Array.from({ length: COUNT }, (_, i) => ({
    ...textSlide(''),
    id: `${P}-s${i}`,
    layers: i === TIMED ? [words(i), countdown()] : [words(i)]
  }))
  return { id: ITEM, kind: 'presentation', name: `${P} Long deck`, color: '#8b9cf5', tags: [], slides, createdAt: now, updatedAt: now }
}

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  closeOverlays: () => void
  setOverlay: (patch: Record<string, unknown>) => void
  refreshLibrary: (collections?: string[], ids?: string[]) => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
}
type Win = { __STORE__: { getState: () => StoreApi } }

const editor = (): Locator => h.page.locator('[data-screen-label="Slide editor"]')
const rail = (): Locator => editor().locator('[data-editor-slides]')
const slideRow = (i: number): Locator => rail().locator(`[data-editor-slide="${P}-s${i}"]`)

/** Whether a row lies wholly within the rail's visible part. */
const inView = (i: number): Promise<boolean> =>
  rail().evaluate((list, id) => {
    const row = list.querySelector(`[data-editor-slide="${id}"]`)
    if (!row) return false
    const a = list.getBoundingClientRect()
    const b = row.getBoundingClientRect()
    return b.top >= a.top - 1 && b.bottom <= a.bottom + 1
  }, `${P}-s${i}`)

/** How many rows draw their slide, rather than holding an empty frame. */
const drawnRows = (): Promise<number> =>
  rail().evaluate((list) => list.querySelectorAll('[data-editor-slide]:has([data-slide-auto])').length)

const isDrawn = (i: number): Promise<boolean> =>
  slideRow(i).evaluate((row) => row.querySelector('[data-slide-auto]') !== null)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await invoke(h.page, 'library:saveItem', seedItem())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary(['items'], [id])
    s.setActiveItem(id)
    s.setScreen('service')
  }, ITEM)
  await expect.poll(async () => ((await storeState<ServiceItem[]>(h.page, 'items')) ?? []).some((i) => i.id === ITEM)).toBe(true)
})

test.afterAll(async () => {
  await invoke(h.page, 'timer:reset').catch(() => undefined)
  await h?.close()
})

test('opened at slide 200, the rail shows that slide, marked, and draws only the rows near the view', async () => {
  const t0 = Date.now()
  await h.page.evaluate(([id, i]) => (window as unknown as Win).__STORE__.getState().openEditor(id as string, i as number), [ITEM, AT] as const)
  await expect(editor()).toBeVisible()
  await expect(slideRow(AT)).toHaveAttribute('data-selected', 'true')
  await expect.poll(() => inView(AT), 'the slide being edited is out of view in the rail').toBe(true)
  await expect.poll(() => isDrawn(AT)).toBe(true)
  console.log(`[163] editor open to the edited row drawn: ${Date.now() - t0} ms`)

  // Every row is there, to count and to click; only the dozen or so near the view draw their slide.
  await expect(rail().locator('[data-editor-slide]')).toHaveCount(COUNT)
  const drawn = await drawnRows()
  expect(drawn, 'no row drew its slide').toBeGreaterThan(0)
  expect(drawn, 'the rail drew rows far from the view').toBeLessThan(40)
  expect(await isDrawn(0), 'the first slide is far from the view').toBe(false)

  // The edited slide's words are fitted to its thumbnail: none of them spill out of the frame.
  const spill = (): Promise<number> =>
    slideRow(AT).evaluate((row) => {
      const frame = row.querySelector('[data-fit-cell]')!.getBoundingClientRect()
      const range = document.createRange()
      const text = row.querySelector(`[data-slide-layer] [style*="font-size"]`) ?? row.querySelector('[data-slide-layer]')!
      range.selectNodeContents(text)
      const ink = range.getBoundingClientRect()
      return Math.max(0, frame.top - ink.top, ink.bottom - frame.bottom, frame.left - ink.left, ink.right - frame.right)
    })
  await expect.poll(spill, 'the edited slide’s words spill out of its thumbnail').toBeLessThan(1)
})

test('the arrow keys walk the deck, and the rail keeps the slide in view', async () => {
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (let n = 0; n < 5; n++) await h.page.keyboard.press('ArrowDown')
  await expect(slideRow(AT + 5)).toHaveAttribute('data-selected', 'true')
  await expect.poll(() => inView(AT + 5)).toBe(true)
  await expect.poll(() => isDrawn(AT + 5)).toBe(true)
  for (let n = 0; n < 5; n++) await h.page.keyboard.press('ArrowUp')
  await expect(slideRow(AT)).toHaveAttribute('data-selected', 'true')
  await expect.poll(() => inView(AT)).toBe(true)
})

test('scrolled to the top, the first slides are drawn and those left far behind are let go', async () => {
  await rail().evaluate((list) => {
    list.scrollTop = 0
  })
  await expect.poll(() => isDrawn(0), 'the first slide was not drawn as it came into view').toBe(true)
  await expect.poll(() => isDrawn(AT), 'a row far out of view kept its slide drawn').toBe(false)
  expect(await drawnRows()).toBeLessThan(40)
  // The slide being edited does not change by scrolling.
  await expect(slideRow(AT)).toHaveAttribute('data-selected', 'true')
  // Clicking a row far down still works once it is scrolled to.
  await slideRow(AT + 10).scrollIntoViewIfNeeded()
  await slideRow(AT + 10).click()
  await expect(slideRow(AT + 10)).toHaveAttribute('data-selected', 'true')
  await expect.poll(() => isDrawn(AT + 10)).toBe(true)
})

test('an edit on the canvas redraws that slide’s thumbnail', async () => {
  const i = AT + 10
  const thumbLayer = slideRow(i).locator(`[data-slide-layer="${P}-w${i}"]`)
  const left = (): Promise<number> => thumbLayer.evaluate((el) => el.getBoundingClientRect().left)
  const before = await left()
  await editor().locator(`[data-editor-layer="${P}-w${i}"]`).click()
  await h.page.keyboard.press('Shift+ArrowRight')
  await expect.poll(left, 'the thumbnail did not follow the edit').toBeGreaterThan(before + 2)
  await h.page.keyboard.press('ControlOrMeta+z')
  await expect.poll(left).toBeLessThan(before + 1)
})

test('a running countdown ticks in the thumbnail of the slide that draws it', async () => {
  await slideRow(TIMED).scrollIntoViewIfNeeded()
  await expect.poll(() => isDrawn(TIMED)).toBe(true)
  const digits = slideRow(TIMED).locator(`[data-slide-layer="${P}-timer"]`)
  await invoke<TimerState>(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await invoke(h.page, 'timer:reset')
  await expect(digits).toContainText('5:00')
  await invoke(h.page, 'timer:start')
  await expect(digits).not.toContainText('5:00', { timeout: 5000 })
  const first = await digits.innerText()
  await expect.poll(() => digits.innerText(), { timeout: 5000 }).not.toBe(first)
  // And on the canvas, with the slide open.
  await slideRow(TIMED).click()
  const canvasDigits = editor().locator(`[class*="frameClip"] [data-slide-layer="${P}-timer"]`)
  const shown = await canvasDigits.innerText()
  await expect.poll(() => canvasDigits.innerText(), { timeout: 5000 }).not.toBe(shown)
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:reset')
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlays())
})

/* ------------------------------------------------- Scripture theme editor */

const themeEditor = (): Locator => h.page.locator('[data-screen-label="Output theme editor"]')
const region = (label: string): Locator => themeEditor().getByRole('button', { name: `${label} region`, exact: true })
const fittedSize = (label: string): Promise<number> =>
  region(label)
    .locator('[class*="fitInner"]')
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))

async function openTheme(): Promise<void> {
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ layoutOpen: true }))
  await expect(themeEditor()).toBeVisible()
  await expect(region('Scripture text')).toBeVisible()
}

test('dragging one region does not fit the words of another again', async () => {
  await openTheme()
  // Settled first: the fits of opening, and of any font arriving, are not the drag's.
  await h.page.waitForTimeout(800)
  // Every change to the Reference region's text size, while the Scripture region is dragged across the stage.
  await region('Reference')
    .locator('[class*="fitInner"]')
    .evaluate((el) => {
      const w = window as unknown as { __fits163?: number; __fitWatch163?: MutationObserver }
      w.__fits163 = 0
      w.__fitWatch163 = new MutationObserver((records) => {
        w.__fits163! += records.length
      })
      w.__fitWatch163.observe(el, { attributes: true, attributeFilter: ['style'] })
    })
  const box = await region('Scripture text').boundingBox()
  if (!box) throw new Error('the Scripture region is not on screen')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await h.page.mouse.move(x, y)
  await h.page.mouse.down()
  await h.page.mouse.move(x + 40, y + 10, { steps: 10 })
  await h.page.mouse.move(x + 80, y + 20, { steps: 10 })
  await h.page.mouse.up()
  const fits = await h.page.evaluate(() => {
    const w = window as unknown as { __fits163?: number; __fitWatch163?: MutationObserver }
    w.__fitWatch163?.disconnect()
    return w.__fits163 ?? -1
  })
  expect(fits, 'the Reference region was fitted again during a drag of the Scripture region').toBe(0)
  // Put back as it was.
  await h.page.keyboard.press('ControlOrMeta+z')
})

test('a new font fits the words again, to the size a fresh open gives them', async () => {
  const font = themeEditor().locator('select[title="Font family"]')
  await region('Scripture text').click()
  const current = await font.inputValue()
  const families = await font.locator('option').evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value))
  const next = families.includes('Georgia') && current !== 'Georgia' ? 'Georgia' : families.find((f) => f !== current)!
  await font.selectOption(next)
  // Settled: fonts load, and the fit follows.
  await h.page.waitForTimeout(600)
  const live = await fittedSize('Scripture text')
  await themeEditor().getByRole('button', { name: 'Save theme' }).click()
  await expect(themeEditor()).toHaveCount(0)
  await openTheme()
  await h.page.waitForTimeout(600)
  expect(await fittedSize('Scripture text'), 'the size fitted after the change is not the one a fresh fit gives').toBeCloseTo(live, 1)
  await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().setOverlay({ layoutOpen: false }))
})
