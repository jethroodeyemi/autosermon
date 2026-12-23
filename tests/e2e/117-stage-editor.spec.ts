/**
 * The stage layout editor: its keys, its fields and what they paint.
 *
 * Driven the way an operator does it, on a layout of its own, with the stage
 * and the audience screen as real output windows (placeholders), because what
 * matters is what they paint. 103 covers the screens and the editor's basics;
 * this covers the rest of the editor.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, pickFont, storeState, type Harness } from './helpers'
import { moreButton, unsaved } from './saving'
import type { Output, ProgramState, StageLayout } from '../../src/shared/types'

let h: Harness
let userData = ''
let STAGE: Output
let AUDIENCE: Output
const switchedOff: string[] = []

const P = '117'
const LAYOUT = `${P}-layout`
const LAYOUT2 = `${P}-layout-two`

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string): Promise<Page> {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const win = windowFor(id)
    if (win) {
      await win.waitForLoadState('domcontentloaded')
      await win.waitForSelector('body', { timeout: 10_000 })
      return win
    }
    await h.page.waitForTimeout(150)
  }
  throw new Error(`the window for ${id} never opened`)
}

const words = (id: string, text: string, x: number, y = 100): Record<string, unknown> => ({
  id,
  kind: 'text',
  text,
  rect: { x, y, w: 300, h: 150 },
  style: {},
  visible: true
})
/** An object of a kind, with its box and nothing else set. */
const object = (id: string, kind: string, x: number, y: number, w = 300, h = 150): Record<string, unknown> => ({
  id,
  kind,
  rect: { x, y, w, h },
  style: {},
  visible: true
})
const layoutOf = (id: string, name: string, objects: unknown[]): Record<string, unknown> => ({
  id,
  name,
  background: '#000000',
  objects,
  createdAt: Date.now(),
  updatedAt: Date.now()
})
const savedLayout = async (id: string): Promise<StageLayout | undefined> =>
  (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts.find((l) => l.id === id)

const editor = (): Locator => h.page.locator('[data-stage-editor]')
const rect = (): Locator => editor().locator('[data-stage-rect]')
const row = (id: string): Locator => editor().locator(`[data-stage-object-row-id="${id}"] button[title]`).last()
const region = (name: string): Locator => editor().locator(`[data-stage-canvas] [aria-label="${name} region"]`)
const inspector = (): Locator => editor().locator('[data-stage-inspector]')
/**
 * The blank canvas, which takes the keyboard back from a field and clears the
 * selection. Clear of the rounded corner, where a click falls through.
 */
const blank = async (): Promise<void> => {
  await editor().locator('[data-stage-canvas]').click({ position: { x: 20, y: 20 } })
}

/** Opens the editor on a layout, as Edit layout on a screen does when given that screen. */
async function openEditor(id: string, outputId: string | null = null): Promise<void> {
  await h.page.evaluate(
    ([layoutId, output]) => {
      const S = (window as unknown as { __STORE__: { getState: () => { openStageEditor: (id: string, out: string | null) => void } } }).__STORE__
      S.getState().openStageEditor(layoutId!, output)
    },
    [id, outputId] as const
  )
  await expect(editor().locator(`[data-stage-layout="${id}"]`)).toHaveAttribute('aria-pressed', 'true')
}

/** Counts the Space presses that reach the window, where the app's own shortcuts (next slide) listen. */
async function countSpaces(): Promise<void> {
  await h.page.evaluate(() => {
    const w = window as unknown as { __spaces?: number; __counting?: boolean }
    w.__spaces = 0
    if (w.__counting) return
    w.__counting = true
    window.addEventListener('keydown', (e) => {
      if (e.key === ' ') w.__spaces = (w.__spaces ?? 0) + 1
    })
  })
}
const spaces = (): Promise<number> => h.page.evaluate(() => (window as unknown as { __spaces?: number }).__spaces ?? 0)

/** The selected object's box as the caption under the canvas reads it. */
async function box(): Promise<{ x: number; y: number; w: number; h: number }> {
  const m = /x (-?[\d.]+) y (-?[\d.]+) w ([\d.]+) h ([\d.]+)/.exec((await rect().innerText()) ?? '')
  if (!m) throw new Error('no object is selected')
  return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }
}

/** Leaves the editor with nothing kept, whatever state it is in. */
async function leaveEditor(): Promise<void> {
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { closeStageEditor: () => void } } }).__STORE__
    S.getState().closeStageEditor()
  })
  await expect(editor()).toHaveCount(0)
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-117-'))
  h = await launch({ userData })
  // Nothing opens over the operator's own screens: two placeholders are the screens under test.
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  STAGE = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  AUDIENCE = await invoke<Output>(h.page, 'program:addOutput', `${P} Audience`, null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage' })
  await invoke(
    h.page,
    'library:saveStageLayout',
    layoutOf(LAYOUT, `${P} Layout`, [
      words('a', 'One', 100),
      words('b', 'Two', 600),
      object('o1', 'output', 1100, 100),
      object('tm', 'timer', 100, 500, 500, 200)
    ])
  )
  await invoke(h.page, 'library:saveStageLayout', layoutOf(LAYOUT2, `${P} Layout two`, [object('o2', 'output', 100, 100)]))
  await invoke(h.page, 'program:stageLayout', STAGE.id, LAYOUT)
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:setStageLive', true)
  await awaitWindow(STAGE.id)
  await awaitWindow(AUDIENCE.id)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:stageMessage', null).catch(() => undefined)
    await invoke(h.page, 'program:blackout', false).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    const layouts = (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot').catch(() => ({ stageLayouts: [] as StageLayout[] }))).stageLayouts
    for (const l of layouts) if (l.id.startsWith(P) || l.name.startsWith(P)) await invoke(h.page, 'library:deleteStageLayout', l.id).catch(() => undefined)
  }
  await h?.close()
})

const importTextOpen = (): Promise<boolean> => storeState<boolean>(h.page, 'quickImportOpen')

test('with a menu or a dialog open, the editor keeps the app’s keys from the live deck', async () => {
  await openEditor(LAYOUT)
  // A dialog: an unsaved change, then Discard changes asks first.
  await editor().locator('[data-stage-add="clock"]').click()
  await moreButton(editor()).click()
  await h.page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
  await h.page.keyboard.press('Shift+I')
  await h.page.waitForTimeout(300)
  expect(await importTextOpen(), 'Shift+I opened Import text from behind the dialog').toBe(false)
  // Escape is the dialog's own: it closes, and the editor stays.
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await expect(editor()).toBeVisible()

  // A menu: the canvas's.
  await editor().locator('[data-stage-canvas]').click({ button: 'right', position: { x: 20, y: 20 } })
  await expect(h.page.getByRole('menu')).toBeVisible()
  await h.page.keyboard.press('Shift+I')
  await h.page.waitForTimeout(300)
  expect(await importTextOpen(), 'Shift+I opened Import text from behind the menu').toBe(false)
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('menu')).toHaveCount(0)
  await expect(editor()).toBeVisible()

  // With nothing open the editor's own keys are back (Shift+I still goes nowhere).
  await blank()
  await h.page.keyboard.press('Shift+I')
  await h.page.waitForTimeout(300)
  expect(await importTextOpen()).toBe(false)
  await leaveEditor()
})

test('Enter and Space on a focused box select it, and Space does not step the live deck', async () => {
  await openEditor(LAYOUT)
  await countSpaces()
  await blank()
  const rowOf = (id: string): Locator => editor().locator(`[data-stage-object-row-id="${id}"]`)
  await expect(rowOf('a')).toHaveAttribute('aria-selected', 'false')

  await region('One').focus()
  await h.page.keyboard.press('Enter')
  await expect(rowOf('a')).toHaveAttribute('aria-selected', 'true')

  await blank()
  await region('Two').focus()
  await h.page.keyboard.press('Space')
  await expect(rowOf('b')).toHaveAttribute('aria-selected', 'true')
  await expect(rowOf('a')).toHaveAttribute('aria-selected', 'false')

  // A button in the editor takes Space for itself, and the deck does not hear it.
  await editor().locator('[data-stage-add="clock"]').focus()
  await h.page.keyboard.press('Space')
  await expect(editor().locator('[data-stage-object-row="clock"]')).toHaveCount(1)
  expect(await spaces(), 'Space reached the app’s next-slide key').toBe(0)
  await leaveEditor()
})

test('Ctrl+B, Ctrl+I and Ctrl+U style the selected text', async () => {
  await openEditor(LAYOUT)
  await row('a').click()
  const style = (): Promise<{ weight: string; italic: string; underline: string }> =>
    editor()
      .locator('[data-stage-canvas] [data-stage-object-id="a"] > div')
      .evaluate((el) => {
        const cs = getComputedStyle(el)
        return { weight: cs.fontWeight, italic: cs.fontStyle, underline: cs.textDecorationLine }
      })
  const before = await style()
  await h.page.keyboard.press('ControlOrMeta+B')
  await expect.poll(async () => (await style()).weight).toBe(Number(before.weight) >= 600 ? '400' : '700')
  await h.page.keyboard.press('ControlOrMeta+I')
  await expect.poll(async () => (await style()).italic).toBe(before.italic === 'italic' ? 'normal' : 'italic')
  await h.page.keyboard.press('ControlOrMeta+U')
  await expect.poll(async () => (await style()).underline).toBe(before.underline.includes('underline') ? 'none' : 'underline')

  // Bold goes back and forth as the B button does: 400 (regular) and 700 (bold).
  await h.page.keyboard.press('ControlOrMeta+B')
  await expect.poll(async () => (await style()).weight).toBe(Number(before.weight) >= 600 ? '700' : '400')
  expect((await program()).blackout).toBe(false)
  await leaveEditor()
})

test('a box follows the pointer to the pixel, and a click that wobbles moves nothing', async () => {
  await openEditor(LAYOUT)
  await row('a').click()
  expect(await box()).toMatchObject({ x: 100, y: 100 })
  const canvas = await editor().locator('[data-stage-canvas]').boundingBox()
  const at = await region('One').boundingBox()
  expect(canvas && at).toBeTruthy()
  const per = canvas!.width / 1920
  const cx = at!.x + at!.width / 2
  const cy = at!.y + at!.height / 2

  // One screen pixel is a few canvas pixels: not enough to be a drag.
  await h.page.mouse.move(cx, cy)
  await h.page.mouse.down()
  await h.page.mouse.move(cx + 1, cy + 1)
  await h.page.mouse.up()
  expect(await box()).toMatchObject({ x: 100, y: 100 })
  await expect(unsaved(editor())).toHaveCount(0)

  // 48 canvas pixels is not on the 1% grid (19.2), and lands where the pointer put it.
  await h.page.mouse.move(cx, cy)
  await h.page.mouse.down()
  await h.page.mouse.move(cx + 48 * per, cy, { steps: 8 })
  await h.page.mouse.up()
  const moved = await box()
  expect(moved.x).toBeGreaterThanOrEqual(147)
  expect(moved.x).toBeLessThanOrEqual(149)
  expect(moved.y).toBe(100)
  await leaveEditor()
})

test('a hex field keeps what is typed and stores only a whole colour', async () => {
  await openEditor(LAYOUT)
  const canvas = editor().locator('[data-stage-canvas]')
  const hex = inspector().getByLabel('Background color', { exact: true })
  await hex.click()
  await hex.press('ControlOrMeta+A')
  await hex.pressSequentially('#33', { delay: 30 })
  // Half a colour is not stored, and not replaced under the caret.
  await expect(hex).toHaveValue('#33')
  await expect(canvas).toHaveCSS('background-color', 'rgb(0, 0, 0)')
  await hex.pressSequentially('6699', { delay: 30 })
  await expect(hex).toHaveValue('#336699')
  await expect(canvas).toHaveCSS('background-color', 'rgb(51, 102, 153)')

  // Something that is not a colour is put back on leaving the field.
  await hex.press('ControlOrMeta+A')
  await hex.pressSequentially('zz', { delay: 30 })
  await expect(canvas).toHaveCSS('background-color', 'rgb(51, 102, 153)')
  await hex.press('Tab')
  await expect(hex).toHaveValue('#336699')

  // Three digits are a colour too, and the Fill box's field behaves the same (at its default 72% opacity).
  await row('a').click()
  await inspector().getByLabel('Fill', { exact: true }).check()
  const fill = inspector().getByLabel('Fill color', { exact: true })
  await fill.click()
  await fill.press('ControlOrMeta+A')
  await fill.pressSequentially('f00', { delay: 30 })
  await expect(editor().locator('[data-stage-canvas] [data-stage-object-id="a"] > div')).toHaveCSS('background-color', 'rgba(255, 0, 0, 0.72)')
  await leaveEditor()
})

test('Border, Shadow, Corner radius and Opacity paint on the box, saved and on the real stage', async () => {
  await openEditor(LAYOUT)
  await row('a').click()
  const obj = editor().locator('[data-stage-canvas] [data-stage-object-id="a"]')

  // The canvas is scaled to fit the panel, so a width or offset in pixels
  // reads smaller there than what is typed; colour and the saved record do not scale.
  await inspector().getByLabel('Border', { exact: true }).check()
  const borderWidth = inspector().getByLabel('Border width', { exact: true })
  await borderWidth.fill('10')
  await borderWidth.press('Enter')
  const borderColor = inspector().getByLabel('Border color', { exact: true })
  await borderColor.click()
  await borderColor.press('ControlOrMeta+A')
  await borderColor.pressSequentially('00ff00', { delay: 20 })
  await borderColor.press('Tab')
  await expect(obj).not.toHaveCSS('border-width', '0px')
  await expect(obj).toHaveCSS('border-color', 'rgb(0, 255, 0)')

  await inspector().getByLabel('Shadow', { exact: true }).check()
  const shadowX = inspector().getByLabel('Shadow X', { exact: true })
  await shadowX.fill('5')
  await shadowX.press('Enter')
  const shadowColor = inspector().getByLabel('Shadow color', { exact: true })
  await shadowColor.click()
  await shadowColor.press('ControlOrMeta+A')
  await shadowColor.pressSequentially('0000ff', { delay: 20 })
  await shadowColor.press('Tab')
  await expect(obj).toHaveCSS('box-shadow', /rgb\(0, 0, 255\)/)

  const radius = inspector().getByLabel('Corner radius', { exact: true })
  await radius.fill('20')
  await radius.press('Enter')
  await expect(obj).not.toHaveCSS('border-radius', '0px')

  const opacity = inspector().getByLabel('Opacity', { exact: true })
  await opacity.fill('50')
  await expect(obj).toHaveCSS('opacity', '0.5')
  await opacity.fill('100')
  await expect(obj).not.toHaveAttribute('style', /opacity/)

  await h.page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await savedLayout(LAYOUT))?.objects.find((o) => o.id === 'a'))
    .toMatchObject({ border: { width: 10, color: '#00ff00' }, radius: 20 })
  await leaveEditor()

  const liveObj = (await awaitWindow(STAGE.id)).locator('[data-stage-object-id="a"]')
  await expect(liveObj).not.toHaveCSS('border-width', '0px')
  await expect(liveObj).toHaveCSS('border-color', 'rgb(0, 255, 0)')
  await expect(liveObj).not.toHaveCSS('border-radius', '0px')
})

test('the Text tab: font, align, case, colour, line height, padding, outline and text shadow all paint', async () => {
  await openEditor(LAYOUT)
  await row('b').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  const box = editor().locator('[data-stage-canvas] [data-stage-object-id="b"] > div')
  const panel = inspector()

  await pickFont(panel, 'Inter')
  await expect(box).toHaveCSS('font-family', /Inter/)

  await panel.getByTitle('Align right').click()
  await expect(box).toHaveCSS('text-align', 'right')
  await panel.getByTitle('Align bottom').click()
  await expect(box).toHaveCSS('justify-content', 'flex-end')
  await panel.getByTitle('Lowercase').click()
  await expect(box).toHaveCSS('text-transform', 'lowercase')

  // Transparent fill on, then off (134 proves off brings back the colour it had).
  await panel.getByLabel('Transparent fill (outline only)').check()
  await expect(box).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
  await panel.getByLabel('Transparent fill (outline only)').uncheck()
  const textColor = panel.getByTitle('Text color').last()
  await textColor.click()
  await textColor.press('ControlOrMeta+A')
  await textColor.pressSequentially('#ff6600', { delay: 20 })
  await textColor.press('Tab')
  await expect(box).toHaveCSS('color', 'rgb(255, 102, 0)')

  // A range input is React-controlled: the value setter has to go through
  // the prototype's, or the assignment is invisible to its onChange.
  const lineHeight = panel.getByLabel('Line height', { exact: true })
  await lineHeight.evaluate((el) => {
    const input = el as HTMLInputElement
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '1.75')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

  const padding = panel.getByLabel('Padding', { exact: true })
  await padding.fill('12')
  await padding.press('Enter')
  await expect(box).not.toHaveCSS('padding', '0px')

  await panel.getByLabel('Outline', { exact: true }).check()
  const outlineWidth = panel.getByLabel('Outline width', { exact: true })
  await outlineWidth.fill('3')
  await outlineWidth.press('Enter')
  const outlineColor = panel.getByLabel('Outline color', { exact: true })
  await outlineColor.click()
  await outlineColor.press('ControlOrMeta+A')
  await outlineColor.pressSequentially('112233', { delay: 20 })
  await outlineColor.press('Tab')
  await expect(box).not.toHaveCSS('-webkit-text-stroke-width', '0px')
  await expect(box).toHaveCSS('-webkit-text-stroke-color', 'rgb(17, 34, 51)')

  await panel.getByLabel('Text shadow', { exact: true }).check()
  const shadowColor = panel.getByLabel('Text shadow color', { exact: true })
  await shadowColor.click()
  await shadowColor.press('ControlOrMeta+A')
  await shadowColor.pressSequentially('abcdef', { delay: 20 })
  await shadowColor.press('Tab')
  await expect(box).toHaveCSS('text-shadow', /rgb\(171, 205, 239\)/)

  await h.page.keyboard.press('ControlOrMeta+s')
  await expect
    .poll(async () => (await savedLayout(LAYOUT))?.objects.find((o) => o.id === 'b')?.style)
    .toMatchObject({
      fontFamily: 'Inter',
      align: 'right',
      verticalAlign: 'bottom',
      textTransform: 'lowercase',
      color: '#ff6600',
      lineHeight: 1.75,
      padding: 12,
      stroke: { width: 3, color: '#112233' },
      shadow: { color: '#abcdef' }
    })
  await leaveEditor()
})

test('the editor opened for a screen stops treating it as the host once another layout is open', async () => {
  await openEditor(LAYOUT, STAGE.id)
  const options = (): Promise<string[]> =>
    inspector().locator('select[title="Output"] option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))

  await row('o1').click()
  // The screen being edited is not offered inside its own layout.
  const here = await options()
  expect(here).not.toContain(STAGE.id)
  expect(here).toContain(AUDIENCE.id)

  // Another layout is not on that screen, so it is offered there.
  await editor().locator(`[data-stage-layout="${LAYOUT2}"]`).click()
  await expect(editor().locator(`[data-stage-layout="${LAYOUT2}"]`)).toHaveAttribute('aria-pressed', 'true')
  await row('o2').click()
  expect(await options()).toContain(STAGE.id)
  await leaveEditor()
})

test('the timer paints the session name in the editor and its thumbnails, until Show name is off', async () => {
  const schedule = {
    id: `${P}-schedule`,
    name: `${P} Schedule`,
    sessions: [{ id: `${P}-s1`, name: `${P} Welcome`, start: '09:00', duration: 300, triggered: false }],
    createdAt: Date.now(),
    updatedAt: Date.now()
  }
  await invoke(h.page, 'timer:setSchedule', schedule)
  await invoke(h.page, 'timer:startSession', schedule.sessions[0]!.id)
  await invoke(h.page, 'timer:pause')

  await openEditor(LAYOUT)
  const label = editor().locator('[data-stage-canvas] [data-stage-object-id="tm"] [data-stage-timer-label]')
  await expect(label).toHaveText(`${P} Welcome`)
  await row('tm').click()
  await inspector().getByLabel('Show name').uncheck()
  await expect(label).toHaveCount(0)
  await inspector().getByLabel('Show name').check()
  await expect(label).toHaveText(`${P} Welcome`)
  await leaveEditor()

  // The rail's Stage tab and Settings › Themes › Stage paint it too.
  await goTo(h.page, 'service')
  await h.page.locator('[data-rail-pane] [role="tab"]', { hasText: 'Stage' }).click()
  await expect(h.page.locator(`[data-stage-screen="${STAGE.id}"] [data-stage-timer-label]`)).toHaveText(`${P} Welcome`)
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, tab?: string) => void } } }).__STORE__
    S.getState().setSettingsPage('themes', 'Stage')
  })
  await expect(h.page.locator(`[data-stage-layout-card="${LAYOUT}"] [data-stage-timer-label]`)).toHaveText(`${P} Welcome`)
  await goTo(h.page, 'service')
})

/** letter-spacing / font-size on the element the renderer actually fits text into. */
async function trackingRatio(leaf: Locator): Promise<number> {
  return leaf.evaluate((el) => {
    const cs = getComputedStyle(el)
    const fontSize = parseFloat(cs.fontSize)
    return fontSize ? (parseFloat(cs.letterSpacing) || 0) / fontSize : NaN
  })
}

test('tracking paints at the size the words are fitted to, not the size of the box around them', async () => {
  await openEditor(LAYOUT)
  await row('a').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  const tracking = inspector().getByLabel('Tracking', { exact: true })
  await tracking.fill('0.3')
  await tracking.press('Enter')

  // The editor canvas paints through the same StageView the projector does, so a
  // mismeasured tracking shows up here first.
  const leaf = editor().locator('[data-stage-canvas] [data-stage-object-id="a"] > div > div')
  await expect.poll(() => trackingRatio(leaf), { timeout: 5_000 }).toBeGreaterThan(0.29)
  expect(await trackingRatio(leaf)).toBeLessThan(0.31)

  await h.page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await savedLayout(LAYOUT))?.objects.find((o) => o.id === 'a')?.style.letterSpacing).toBe(0.3)
  await leaveEditor()

  // The real stage output, at its own size, agrees (after the save round-trips there).
  const liveLeaf = (await awaitWindow(STAGE.id)).locator('[data-stage-object-id="a"] > div > div')
  await expect.poll(() => trackingRatio(liveLeaf), { timeout: 5_000 }).toBeGreaterThan(0.29)
  expect(await trackingRatio(liveLeaf)).toBeLessThan(0.31)
})

/** Settings › Themes › Stage. */
const stageThemesTab = async (): Promise<void> => {
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, tab?: string) => void } } }).__STORE__
    S.getState().setSettingsPage('themes', 'Stage')
  })
}
const layoutsNow = (): Promise<StageLayout[]> =>
  invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot').then((s) => s.stageLayouts)
const card = (id: string): Locator => h.page.locator(`[data-stage-layout-card="${id}"]`)

test('Settings › Themes › Stage: + New layout, Edit, Duplicate, Rename and Delete, and "used by"', async () => {
  await goTo(h.page, 'service')
  await stageThemesTab()
  await expect(card(LAYOUT)).toBeVisible()
  await expect(card(LAYOUT)).toContainText(STAGE.name)
  await expect(card(LAYOUT2)).not.toContainText(STAGE.name)

  // + New layout (the header action, before the grid's own tile): a blank layout, opened in the editor at once.
  const before = (await layoutsNow()).map((l) => l.id)
  await h.page.getByRole('button', { name: '+ New layout', exact: true }).first().click()
  await expect(editor()).toBeVisible()
  const madeId = (await layoutsNow()).map((l) => l.id).find((id) => !before.includes(id))!
  await leaveEditor()
  await expect(card(madeId)).toBeVisible()

  // Card ✎ opens the editor on it.
  await card(madeId).locator('button[title="Edit"]').click()
  await expect(editor().locator(`[data-stage-layout="${madeId}"]`)).toHaveAttribute('aria-pressed', 'true')
  await leaveEditor()

  // Card ⧉ duplicates it.
  const countBefore = (await layoutsNow()).length
  await card(madeId).locator('button[title="Duplicate"]').click()
  await expect.poll(async () => (await layoutsNow()).length).toBe(countBefore + 1)
  const copyId = (await layoutsNow()).map((l) => l.id).find((id) => id !== madeId && !before.includes(id))!

  // Menu Rename.
  await card(copyId).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
  await h.page.getByRole('dialog').locator('input').fill(`${P} renamed layout`)
  await h.page.getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(card(copyId)).toContainText(`${P} renamed layout`)

  // Menu Delete, with a confirm; nothing is using it so there is nothing to reset.
  await card(copyId).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await expect(h.page.getByRole('dialog')).toContainText('renamed layout')
  await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => (await layoutsNow()).some((l) => l.id === copyId)).toBe(false)

  // Delete on a layout a stage screen uses resets that screen first.
  await invoke(h.page, 'program:stageLayout', STAGE.id, madeId)
  await stageThemesTab()
  await expect(card(madeId)).toContainText(STAGE.name)
  await card(madeId).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
  await h.page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(async () => (await layoutsNow()).some((l) => l.id === madeId)).toBe(false)
  expect((await invoke<Output[]>(h.page, 'program:outputs')).find((o) => o.id === STAGE.id)?.stageLayoutId).toBeNull()
  // Put the fixture layout back, for whichever test runs after this one.
  await invoke(h.page, 'program:stageLayout', STAGE.id, LAYOUT)
  await goTo(h.page, 'service')
})

test('every object kind the toolbar can add paints something, in the canvas and on the real stage', async () => {
  await openEditor(LAYOUT)
  const fromMenu = async (button: string, item: string): Promise<void> => {
    await editor().getByRole('button', { name: button, exact: true }).click()
    await h.page.getByRole('menuitem', { name: item, exact: true }).click()
  }
  await fromMenu('Current slide ▾', 'Text')
  await fromMenu('Current slide ▾', 'Picture')
  await fromMenu('Current slide ▾', 'Notes')
  await fromMenu('Next slide ▾', 'Text')
  await fromMenu('Next slide ▾', 'Picture')
  await editor().locator('[data-stage-add="item"]').click()
  await editor().locator('[data-stage-add="group"]').click()

  const kinds = ['current-text', 'current-slide', 'notes', 'next-text', 'next-slide', 'item', 'group']
  const canvas = editor().locator('[data-stage-canvas]')
  // The editor paints with placeholders (nothing is live here), which the picture
  // kinds show as a labelled empty frame rather than `data-stage-picture`.
  for (const kind of kinds) await expect(canvas.locator(`[data-stage-object="${kind}"]`)).toHaveCount(1)

  await h.page.keyboard.press('ControlOrMeta+s')
  await expect.poll(async () => (await savedLayout(LAYOUT))?.objects.map((o) => o.kind)).toEqual(
    expect.arrayContaining(kinds)
  )
  await leaveEditor()

  const win = await awaitWindow(STAGE.id)
  for (const kind of kinds) await expect(win.locator(`[data-stage-object="${kind}"]`)).toHaveCount(1)
  // Current slide always frames (blank without one); next slide, with nothing
  // waiting to go next in this fixture, paints the box but nothing inside it.
  await expect(win.locator('[data-stage-picture="current"]')).toHaveCount(1)
})
