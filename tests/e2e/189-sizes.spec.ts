/**
 * Sizes, as ProPresenter has them: a presentation's canvas size (the editor's
 * Canvas tab, and Size on its library menu), a placeholder's size, and the
 * part of a monitor an output uses (Output target, Alignment, Add output).
 *
 * Each is set the way an operator sets it, then read from the library or the
 * program, and from the boxes the audience window paints.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { invoke, menuEntry } from './helpers'
import { CANVAS, Rig, near, shapeLayer, slideOf, textLayer } from './editor-kit'
import type { Output, ProgramState, ServiceItem, Slide, TextLayer } from '../../src/shared/types'

const P = 'e189'
const rig = new Rig(P)
const FAKE = 990_189

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await rig.start()
})

test.afterAll(async () => {
  await rig.stop()
})

/* ------------------------------------------------------------ reading */

const page = (): Page => rig.page
const size = (scope: Locator): Locator => scope.getByRole('combobox', { name: 'Size', exact: true })
const ONE = `${P}-one`
const words = (slide: Slide): TextLayer => slide.layers.find((l): l is TextLayer => l.kind === 'text')!
const box = (id: string): Locator => page().locator(`[data-output="${id}"]`).last()
const outputs = async (): Promise<Output[]> => (await invoke<ProgramState>(page(), 'program:state')).outputs

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  let last = await read()
  while (Date.now() < deadline) {
    last = await read()
    if (ok(last)) return last
    await page().waitForTimeout(100)
  }
  throw new Error(`${what}: last saw ${JSON.stringify(last, (key, v) => (key === 'win' ? undefined : v))}`)
}

const typeSize = async (width: number, height: number): Promise<void> => {
  const dialog = page().getByRole('dialog', { name: 'Custom size' })
  await dialog.getByLabel('Width').fill(String(width))
  await dialog.getByLabel('Height').fill(String(height))
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog).toHaveCount(0)
}

/**
 * Where the slide is painted in the audience window, as its own pixels there:
 * read from the bar across its foot, which is as wide as it is.
 */
const painted = (win: Page): Promise<{ left: number; width: number; foot: number; bar: number; window: { w: number; h: number } }> =>
  win.evaluate((id) => {
    const layer = document.querySelector(`[data-program-content] [data-slide-layer="${id}"]`)
    if (!layer) throw new Error('the slide is not up')
    const r = layer.getBoundingClientRect()
    return { left: r.left, width: r.width, foot: r.bottom, bar: r.height, window: { w: innerWidth, h: innerHeight } }
  }, `${ONE}-bar-0`)

/* ------------------------------------------------------------- canvas */

test('Canvas › Size: the slides take it, words and boxes with them, and going back gives the slide it was', async () => {
  const slides = [0, 1].map((n) =>
    slideOf(`${ONE}-${n}`, [
      shapeLayer(`${ONE}-bar-${n}`, 'rectangle', { x: 0, y: 980, w: 1920, h: 100 }),
      textLayer(`${ONE}-words-${n}`, `Every shape ${n}`)
    ])
  )
  await rig.putItem(ONE, `${P} Every shape`, slides)
  const was = await rig.saved(ONE)
  await rig.openEditor(ONE)
  await rig.tab('Canvas')
  const pick = size(rig.pane)
  await expect(pick).toHaveValue('1920x1080')

  await pick.selectOption('1024x768')
  await rig.save()
  let saved = await rig.saved(ONE)
  // Every slide of the presentation, not only the one open.
  expect(saved.slides.map((s) => s.size)).toEqual([
    { width: 1024, height: 768 },
    { width: 1024, height: 768 }
  ])
  // Words by the smaller of the two sides' scales, the full-width bar still across the foot.
  near(words(saved.slides[0]).style.fontSize, 100 * (1024 / 1920), 0.05)
  const bar = saved.slides[0].layers[0].rect
  expect([bar.x, bar.w]).toEqual([0, 1024])
  near(bar.y + bar.h, 768, 0.5)
  const canvas = (await page().locator(CANVAS).first().boundingBox())!
  near((canvas.width / canvas.height) * 100, (1024 / 768) * 100, 1)

  await pick.selectOption('1920x1080')
  await rig.save()
  saved = await rig.saved(ONE)
  expect(saved.slides).toEqual(was.slides)
})

test('Custom…: a wide size typed, and a wide slide is whole in the middle of a 16:9 screen', async () => {
  const pick = size(rig.pane)
  await pick.selectOption('custom')
  await typeSize(3840, 1080)
  await expect(pick).toHaveValue('3840x1080')
  await rig.push('Every shape 0')
  expect((await rig.savedSlide()).size).toEqual({ width: 3840, height: 1080 })
  // As wide as the screen, so 9/32 of that high, half of it each side of the middle.
  const at = await painted(rig.out)
  near(at.left, 0, 1)
  near(at.width, at.window.w, 1)
  near(at.bar, (at.window.w / 3840) * 100, 1)
  near(at.foot, at.window.h / 2 + (at.window.w * 9) / 64, 2)
  // The type stays a number of its own: a refused size leaves the field and the slide as they were.
  await pick.selectOption('custom')
  const dialog = page().getByRole('dialog', { name: 'Custom size' })
  await dialog.getByLabel('Width').fill('4')
  await expect(dialog.getByRole('button', { name: 'OK' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(pick).toHaveValue('3840x1080')
  await rig.closeEditor()
})

test('the library’s Size menu: checked at the size it is, and every slide takes the one chosen', async () => {
  await rig.store('setScreen', 'service')
  const row = page().locator(`[data-lib-item="${ONE}"]:visible`).first()
  if (!(await row.isVisible())) await page().getByText('Presentations', { exact: true }).first().click()
  await row.click({ button: 'right' })
  await menuEntry(page(), 'Size').hover()
  const sub = page().locator('[role="menu"][aria-label="Size"]')
  await expect(sub.getByText('Screens', { exact: true })).toBeVisible()
  await expect(sub.getByText('Common sizes', { exact: true })).toBeVisible()
  // Not one of the common ones: Custom… says what it is.
  await expect(sub.getByRole('menuitem', { name: /Custom…/ }).or(sub.getByRole('menuitemcheckbox', { name: /Custom…/ }))).toContainText('3840 × 1080')
  await menuEntry(page(), '1080 × 1920', sub).click()
  const saved = await until(
    () => rig.saved(ONE),
    (i: ServiceItem) => i.slides.every((s) => s.size?.width === 1080 && s.size.height === 1920),
    'the slides never took the size'
  )
  expect(saved.slides).toHaveLength(2)

  await row.click({ button: 'right' })
  await menuEntry(page(), 'Size').hover()
  await sub.getByRole('menuitem', { name: /Custom…/ }).or(sub.getByRole('menuitemcheckbox', { name: /Custom…/ })).click()
  await typeSize(3840, 1080)
  await until(
    () => rig.saved(ONE),
    (i: ServiceItem) => i.slides.every((s) => s.size?.width === 3840 && s.size.height === 1080),
    'the slides never took the size typed'
  )
  // The deck's cards are the slides' shape.
  await row.click()
  const card = page().locator('[data-tour="slides"] [data-slide-index="0"]').first()
  await expect(card).toBeVisible()
  await expect
    .poll(() => card.evaluate((el) => {
      const shapes = [el, ...el.querySelectorAll('*')].map((e) => (e as HTMLElement).offsetWidth / Math.max(1, (e as HTMLElement).offsetHeight))
      return shapes.some((shape) => Math.abs(shape - 3840 / 1080) < 0.06)
    }))
    .toBe(true)
})

/* ------------------------------------------------------------- screens */

test('a placeholder’s Size: the window takes the shape, and a slide of that shape fills it', async () => {
  const placeholder = (await outputs()).find((o) => o.windowed)!
  await page().evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
    S.getState().setSettingsPage('display')
  })
  const pick = size(box(placeholder.id))
  await expect(pick).toHaveValue('1920x1080')
  await pick.selectOption('custom')
  await typeSize(3840, 1080)
  await until(outputs, (all) => all.find((o) => o.id === placeholder.id)?.size?.width === 3840, 'the placeholder never took the size')
  // The placeholder opens again, in its new shape.
  const reopened = await until(
    async () => {
      const win = rig.h.app.windows().find((w) => !w.isClosed() && w.url().includes('projection.html') && w.url().includes(placeholder.id))
      const shape = await win?.evaluate(() => innerWidth / innerHeight).catch(() => 0)
      return win && shape ? { win, shape } : null
    },
    (now) => now !== null && Math.abs(now.shape - 3840 / 1080) < 0.03,
    'the window never took the shape'
  )
  rig.out = reopened!.win
  const slide = (await rig.saved(ONE)).slides[0]
  await invoke(page(), 'program:show', { type: 'slide', itemId: ONE, slideIndex: 0, slide })
  await rig.settle('Every shape 0')
  const at = await painted(rig.out)
  near(at.left, 0, 2)
  near(at.width, at.window.w, 4)
  near(at.foot, at.window.h, 4)
})

test('Output target: half a monitor, and Add output puts a second output on the other half', async () => {
  await rig.h.app.evaluate(({ screen }, id) => {
    const real = screen.getAllDisplays.bind(screen)
    const fake = { ...screen.getPrimaryDisplay(), id, label: 'E2E splitter', internal: false }
    screen.getAllDisplays = () => [...real(), fake]
    screen.emit('display-added', {}, fake)
  }, FAKE)
  const first = await until(outputs, (all) => all.some((o) => !o.windowed && o.displayId === FAKE), 'the monitor never got its output').then(
    (all) => all.find((o) => o.displayId === FAKE)!
  )
  await invoke(page(), 'program:updateOutput', first.id, { enabled: false })
  const whole = first.size ?? { width: 1920, height: 1080 }

  const target = box(first.id).getByRole('combobox', { name: 'Output target', exact: true })
  await expect(target).toHaveValue('full')
  await expect(page().getByRole('button', { name: 'Add output', exact: true })).toHaveCount(0)
  await target.selectOption({ label: '2 × 1' })
  const half = await until(outputs, (all) => all.find((o) => o.id === first.id)?.target?.split === '2x1', 'the output never took half').then(
    (all) => all.find((o) => o.id === first.id)!
  )
  expect(half.target).toEqual({ split: '2x1', part: 0 })
  near(half.size?.width ?? 1920, whole.width / 2, 1)
  near(half.size?.height ?? 1080, whole.height, 1)

  await page().getByRole('button', { name: 'Add output', exact: true }).click()
  const second = await until(outputs, (all) => all.filter((o) => !o.windowed && o.displayId === FAKE).length === 2, 'no second output').then(
    (all) => all.find((o) => o.displayId === FAKE && o.id !== first.id)!
  )
  expect(second.target).toEqual({ split: '2x1', part: 1 })
  // Both halves taken: nothing left to add to, and the first one's Alignment says whose the other half is.
  await expect(page().getByRole('button', { name: 'Add output', exact: true })).toHaveCount(0)
  await expect(box(first.id).getByRole('combobox', { name: 'Alignment', exact: true }).locator('option').nth(1)).toContainText(second.name)
  await invoke(page(), 'program:removeOutput', second.id)
})
