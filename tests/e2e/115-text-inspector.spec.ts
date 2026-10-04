/**
 * The Text inspector, control by control.
 *
 * Each control is driven from the inspector, and what it did is read three
 * ways: off the editor's canvas at once, off the saved slide after Save, and
 * off the audience output once the saved slide is on it. A control that only
 * changed one of the three is a bug the audit found more than once (the box
 * opacity that faded the words, the timer that ignored its font).
 */
import { expect, test } from '@playwright/test'
import { Rig, rgba, near, slideOf, textLayer, timerLayer, type LayerProbe } from './editor-kit'
import { invoke } from './helpers'
import type { Layer, Schedule, TextLayer, TimerLayer, TimerState } from '../../src/shared/types'

const P = '115'
const ITEM = `${P}-text`
const T = `${P}-t1`

const rig = new Rig(P)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await rig.start()
  await rig.putItem(ITEM, `${P} Text`, [
    slideOf(`${P}-s0`, [textLayer(T, 'Grace and peace to you\nfrom God our Father')])
  ])
  await rig.openEditor(ITEM)
  await rig.select(T)
})

test.afterAll(async () => {
  await rig.stop()
})

/**
 * Drives one control, then reads the result off the canvas, the saved slide
 * and the output. `painted` runs on the canvas and on the output.
 */
async function drive<L extends Layer = TextLayer>(
  act: () => Promise<void>,
  saved: (layer: L) => void,
  painted: (p: LayerProbe, where: 'canvas' | 'output') => void,
  id = T
): Promise<void> {
  await act()
  await expect(async () => painted(await rig.onCanvas(id), 'canvas')).toPass({ timeout: 5_000 })
  await rig.push()
  saved(await rig.savedLayer<L>(id))
  painted(await rig.onOutput(id), 'output')
}

const style = (id = T): Promise<TextLayer['style']> => rig.savedLayer<TextLayer>(id).then((l) => l.style)

test('bold, italic, underline and strikethrough', async () => {
  test.setTimeout(180_000)
  const bold = rig.pane.locator('button[title^="Bold"]')
  const italic = rig.pane.locator('button[title^="Italic"]')
  const underline = rig.pane.locator('button[title^="Underline"]')
  const strike = rig.pane.locator('button[title="Strikethrough"]')

  // The fixture is at 600, which the button reads as bold: the first press takes it off.
  await expect(bold).toHaveAttribute('aria-pressed', 'true')
  await drive(
    () => bold.click(),
    (l) => expect(l.style.fontWeight).toBe(400),
    (p) => expect(p.box.fontWeight).toBe('400')
  )
  await expect(bold).toHaveAttribute('aria-pressed', 'false')
  await drive(
    () => bold.click(),
    (l) => expect(l.style.fontWeight).toBe(700),
    (p) => expect(p.box.fontWeight).toBe('700')
  )

  await drive(
    () => italic.click(),
    (l) => expect(l.style.italic).toBe(true),
    (p) => expect(p.box.fontStyle).toBe('italic')
  )
  await drive(
    () => underline.click(),
    (l) => expect(l.style.underline).toBe(true),
    (p) => expect(p.box.textDecorationLine).toBe('underline')
  )
  await drive(
    () => strike.click(),
    (l) => expect(l.style.strikethrough).toBe(true),
    (p) => expect(p.box.textDecorationLine).toBe('underline line-through')
  )
  // And each comes off again.
  await drive(
    () => italic.click(),
    (l) => expect(l.style.italic).toBe(false),
    (p) => expect(p.box.fontStyle).toBe('normal')
  )
  await drive(
    () => underline.click(),
    (l) => expect(l.style.underline).toBe(false),
    (p) => expect(p.box.textDecorationLine).toBe('line-through')
  )
  await drive(
    () => strike.click(),
    (l) => expect(l.style.strikethrough).toBe(false),
    (p) => expect(p.box.textDecorationLine).toBe('none')
  )
})

test('alignment, vertical alignment and case', async () => {
  test.setTimeout(180_000)
  for (const [title, value] of [
    ['Align left', 'left'],
    ['Align right', 'right'],
    ['Justify', 'justify'],
    ['Align center', 'center']
  ] as const) {
    await drive(
      () => rig.pane.locator(`button[title="${title}"]`).click(),
      (l) => expect(l.style.align).toBe(value),
      (p) => expect(p.box.textAlign).toBe(value)
    )
    await expect(rig.pane.locator(`button[title="${title}"]`)).toHaveAttribute('aria-pressed', 'true')
  }

  for (const [title, value, flex] of [
    ['Align top', 'top', 'flex-start'],
    ['Align bottom', 'bottom', 'flex-end'],
    ['Align middle', 'middle', 'center']
  ] as const) {
    await drive(
      () => rig.pane.locator(`button[title="${title}"]`).click(),
      (l) => expect(l.style.verticalAlign).toBe(value),
      (p) => expect(p.box.justifyContent).toBe(flex)
    )
  }

  // Each case button sets its case; pressing it again turns it off.
  for (const [title, value] of [
    ['Uppercase', 'uppercase'],
    ['Lowercase', 'lowercase'],
    ['Capitalize', 'capitalize']
  ] as const) {
    await drive(
      () => rig.pane.locator(`button[title="${title}"]`).click(),
      (l) => expect(l.style.textTransform).toBe(value),
      (p) => expect(p.box.textTransform).toBe(value)
    )
    await drive(
      () => rig.pane.locator(`button[title="${title}"]`).click(),
      (l) => expect(l.style.textTransform).toBe('none'),
      (p) => expect(p.box.textTransform).toBe('none')
    )
  }
})

test('font family and colour', async () => {
  test.setTimeout(180_000)
  const family = rig.pane.locator('select[title="Font family"]')
  for (const name of ['Georgia', 'Anton', 'Geist Mono', 'Geist']) {
    await drive(
      () => family.selectOption(name).then(() => undefined),
      (l) => expect(l.style.fontFamily).toBe(name),
      (p) => expect(p.box.fontFamily).toContain(name === 'Geist Mono' ? 'Geist Mono' : name)
    )
  }

  const swatch = rig.pane.locator('input[type="color"][title="Text color"]')
  const hex = rig.pane.locator('input[title="Text color"]:not([type="color"])')

  // The swatch.
  await drive(
    () => swatch.fill('#ff0000'),
    (l) => expect(l.style.color).toBe('#ff0000'),
    (p) => expect(rgba(p.box.color)).toEqual([255, 0, 0, 1])
  )

  // A typed hex is applied only once it is a colour, and the field is not rewritten under the cursor.
  await hex.click()
  await hex.press('Control+A')
  await hex.press('Delete')
  await hex.pressSequentially('#')
  await expect(hex).toHaveValue('#')
  expect(rgba((await rig.onCanvas(T)).box.color)).toEqual([255, 0, 0, 1])
  await hex.pressSequentially('00ff')
  await expect(hex).toHaveValue('#00ff')
  await hex.pressSequentially('88')
  await expect(hex).toHaveValue('#00ff88')
  await hex.press('Enter')
  await rig.push()
  expect((await style()).color).toBe('#00ff88')
  expect(rgba((await rig.onCanvas(T)).box.color)).toEqual([0, 255, 136, 1])
  expect(rgba((await rig.onOutput(T)).box.color)).toEqual([0, 255, 136, 1])

  // Transparent fill is outline only.
  const clear = rig.pane.getByLabel('Transparent fill (outline only)')
  await drive(
    () => clear.check(),
    (l) => expect(l.style.color).toBe('transparent'),
    (p) => expect(rgba(p.box.color)[3]).toBe(0)
  )
  await drive(
    () => clear.uncheck(),
    (l) => expect(l.style.color).toBe('#ffffff'),
    (p) => expect(rgba(p.box.color)).toEqual([255, 255, 255, 1])
  )
})

test('size is what is typed, and empty is automatic', async () => {
  test.setTimeout(180_000)
  const size = rig.pane.getByLabel('Font size', { exact: true })
  const sizeOf = async (): Promise<number | null> => (await style()).fontSize

  // 120 typed a digit at a time stays 120: the 1 and the 12 on the way are not sizes.
  await size.click()
  await size.press('Control+A')
  await size.press('Delete')
  await size.pressSequentially('120')
  await expect(size).toHaveValue('120')
  await size.press('Enter')
  await expect(size).toHaveValue('120')
  await rig.push()
  expect(await sizeOf()).toBe(120)
  for (const p of [await rig.onCanvas(T), await rig.onOutput(T)]) near(p.leaf!.fontSize, 120 * p.unit, 0.6)

  // Below the minimum, leaving the field settles on it.
  await rig.type(size, '2')
  await expect(size).toHaveValue('4')
  await rig.push()
  expect(await sizeOf()).toBe(4)

  // A decimal point and a size in the hundreds are typeable.
  await rig.type(size, '64.5')
  await rig.push()
  expect(await sizeOf()).toBe(64.5)
  await rig.type(size, '600')
  await rig.push()
  expect(await sizeOf()).toBe(600)
  near((await rig.onOutput(T)).leaf!.fontSize, 600 * (await rig.onOutput(T)).unit, 0.6)

  // Empty is "auto": the size the slide would have with none chosen.
  await rig.type(size, '')
  await rig.push()
  expect(await sizeOf()).toBeNull()
  for (const p of [await rig.onCanvas(T), await rig.onOutput(T)]) near(p.leaf!.fontSize, 81 * p.unit, 0.6)
  await expect(size).toHaveAttribute('placeholder', 'auto')

  await rig.type(size, '100')
  await rig.push()
  expect(await sizeOf()).toBe(100)
})

test('autofit: off keeps the size, shrink only comes down, both fills the box', async () => {
  test.setTimeout(180_000)
  const size = rig.pane.getByLabel('Font size', { exact: true })
  const mode = rig.select_(/^Autofit/)
  const leaf = async (where: 'canvas' | 'output'): Promise<{ px: number; unit: number }> => {
    const p = where === 'canvas' ? await rig.onCanvas(T) : await rig.onOutput(T)
    return { px: p.leaf!.fontSize / p.unit, unit: p.unit }
  }

  await rig.type(size, '40')
  await drive(
    () => mode.selectOption('off').then(() => undefined),
    (l) => expect(l.style.autofit).toBe('off'),
    (p) => near(p.leaf!.fontSize / p.unit, 40, 0.6)
  )
  // Both: a small size grows to fill the box.
  await drive(
    () => mode.selectOption('both').then(() => undefined),
    (l) => expect(l.style.autofit).toBe('both'),
    (p) => expect(p.leaf!.fontSize / p.unit).toBeGreaterThan(60)
  )
  // Shrink only: a small size stays small.
  await drive(
    () => mode.selectOption('shrink').then(() => undefined),
    (l) => expect(l.style.autofit).toBe('shrink'),
    (p) => near(p.leaf!.fontSize / p.unit, 40, 0.6)
  )
  // And a size too big for the box comes down.
  await rig.type(size, '900')
  await rig.push()
  expect((await leaf('canvas')).px).toBeLessThan(900)
  expect((await leaf('output')).px).toBeLessThan(900)
  await drive(
    () => mode.selectOption('off').then(() => undefined),
    (l) => expect(l.style.autofit).toBe('off'),
    (p) => near(p.leaf!.fontSize / p.unit, 900, 0.6)
  )
  await rig.type(size, '100')
  await rig.push()
})

test('line height, padding and tracking', async () => {
  test.setTimeout(180_000)
  const lh = rig.pane.getByLabel('Line height', { exact: true })
  const padding = rig.pane.getByLabel('Padding', { exact: true })
  const tracking = rig.pane.getByLabel('Tracking', { exact: true })

  await drive(
    () => lh.fill('1.5'),
    (l) => expect(l.style.lineHeight).toBe(1.5),
    (p) => near(p.leaf!.lineHeight, p.leaf!.fontSize * 1.5, 0.6)
  )
  await drive(
    () => lh.fill('1'),
    (l) => expect(l.style.lineHeight).toBe(1),
    (p) => near(p.leaf!.lineHeight, p.leaf!.fontSize, 0.6)
  )

  await drive(
    () => rig.type(padding, '40'),
    (l) => expect(l.style.padding).toBe(40),
    (p) => near(parseFloat(p.box.paddingTop), 40 * p.unit, 0.6)
  )
  await drive(
    () => rig.type(padding, '0'),
    (l) => expect(l.style.padding).toBe(0),
    (p) => expect(parseFloat(p.box.paddingTop)).toBe(0)
  )

  // Tracking is in ems: a leading minus and a decimal point are typeable, and the gap scales with the type.
  await drive(
    () => rig.type(tracking, '0.15'),
    (l) => expect(l.style.letterSpacing).toBe(0.15),
    (p) => near(p.leaf!.letterSpacing, 0.15 * p.leaf!.fontSize, 0.6)
  )
  await drive(
    () => rig.type(tracking, '-0.05'),
    (l) => expect(l.style.letterSpacing).toBe(-0.05),
    (p) => near(p.leaf!.letterSpacing, -0.05 * p.leaf!.fontSize, 0.6)
  )
  await expect(tracking).toHaveValue('-0.05')
  await drive(
    () => rig.type(tracking, '0'),
    (l) => expect(l.style.letterSpacing).toBe(0),
    (p) => expect(p.leaf!.letterSpacing).toBe(0)
  )
})

test('list: off, bullets and numbers', async () => {
  test.setTimeout(180_000)
  const list = (name: string) => rig.pane.getByRole('button', { name, exact: true })

  await drive(
    () => list('Bullets').click(),
    (l) => expect(l.style.list).toBe('bullet'),
    (p) => {
      expect(p.leaf!.listType).toBe('disc')
      // One bullet per line of the text box.
      expect(p.leaf!.listItems).toBe(2)
    }
  )
  await drive(
    () => list('Numbers').click(),
    (l) => expect(l.style.list).toBe('number'),
    (p) => {
      expect(p.leaf!.listType).toBe('decimal')
      expect(p.leaf!.listItems).toBe(2)
    }
  )
  await drive(
    () => list('Off').click(),
    (l) => expect(l.style.list).toBe('none'),
    (p) => {
      expect(p.leaf!.listType).toBeNull()
      expect(p.leaf!.listItems).toBe(0)
    }
  )
})

test('text box background and its opacity', async () => {
  test.setTimeout(180_000)
  const box = rig.pane.getByLabel('Text box background', { exact: true })
  const opacity = rig.pane.getByLabel('Text box background opacity')

  // Off to begin with: no fill, and no opacity slider to move.
  await expect(box).not.toBeChecked()
  await expect(opacity).toHaveCount(0)

  // On: the default tint at the default 72%. The fill is faded; the words and the box are not.
  await drive(
    () => box.check(),
    (l) => {
      expect(l.style.boxBackground).toBe('rgba(0,0,0,.55)')
      expect(l.style.boxOpacity).toBe(72)
    },
    (p) => {
      near(rgba(p.box.backgroundColor)[3], 0.55 * 0.72, 0.01)
      expect(p.box.opacity).toBe('1')
      expect(p.wrap.opacity).toBe('1')
      expect(rgba(p.box.color)).toEqual([255, 255, 255, 1])
    }
  )
  await expect(opacity).toHaveValue('72')

  // 100% is the colour exactly as chosen.
  await drive(
    () => opacity.fill('100'),
    (l) => expect(l.style.boxOpacity).toBe(100),
    (p) => near(rgba(p.box.backgroundColor)[3], 0.55, 0.01)
  )
  // 0% is a fill you cannot see; the words stay.
  await drive(
    () => opacity.fill('0'),
    (l) => expect(l.style.boxOpacity).toBe(0),
    (p) => {
      expect(rgba(p.box.backgroundColor)[3]).toBe(0)
      expect(p.box.opacity).toBe('1')
    }
  )
  await drive(
    () => opacity.fill('50'),
    (l) => expect(l.style.boxOpacity).toBe(50),
    (p) => near(rgba(p.box.backgroundColor)[3], 0.55 * 0.5, 0.01)
  )

  // Off again takes the fill away.
  await drive(
    () => box.uncheck(),
    (l) => expect(l.style.boxBackground).toBeNull(),
    (p) => expect(rgba(p.box.backgroundColor)[3]).toBe(0)
  )
  await expect(opacity).toHaveCount(0)
})

/** A look's colour as the page computes it. */
const hexRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

/** `rgb(1, 2, 3) 4px 5px 6px` as numbers. */
const shadowOf = (css: string): { color: [number, number, number, number]; x: number; y: number; blur: number } | null => {
  if (!css || css === 'none') return null
  const color = css.match(/rgba?\([^)]*\)/)?.[0]
  const nums = css
    .replace(/rgba?\([^)]*\)/, '')
    .match(/-?[\d.]+(?=px)/g)
    ?.map(Number)
  if (!color || !nums) return null
  return { color: rgba(color), x: nums[0], y: nums[1], blur: nums[2] }
}

interface LookWant {
  name: string
  color: string
  weight: number
  tf: string
  ls: number
  stroke: { width: number; color: [number, number, number, number] } | null
  shadow: { x: number; y: number; blur: number; color: [number, number, number, number] } | null
  font?: string
  align?: string
  valign?: string
  lh?: number
}

test('the looks set the type they show', async () => {
  test.setTimeout(300_000)
  const looks: LookWant[] = [
    { name: 'Neon street', color: '#ffffff', weight: 700, tf: 'uppercase', ls: 0.02, stroke: null, shadow: { x: 0, y: 0, blur: 42, color: [168, 85, 247, 1] } },
    { name: 'Outline pop', color: 'transparent', weight: 800, tf: 'uppercase', ls: 0.01, stroke: { width: 3, color: [255, 255, 255, 1] }, shadow: null },
    { name: 'Hollow + serif', color: 'transparent', weight: 700, tf: 'none', ls: 0, stroke: { width: 2, color: [240, 162, 75, 1] }, shadow: null, font: 'Georgia' },
    { name: 'Retro RGB', color: '#f5f5f5', weight: 700, tf: 'uppercase', ls: 0.04, stroke: { width: 1.5, color: [229, 72, 77, 1] }, shadow: { x: 6, y: 6, blur: 0, color: [34, 211, 238, 1] } },
    { name: 'Celebrate', color: '#f0a24b', weight: 800, tf: 'uppercase', ls: 0.02, stroke: null, shadow: { x: 0, y: 8, blur: 24, color: [0, 0, 0, 0.65] } },
    { name: 'Hero split', color: '#ffffff', weight: 800, tf: 'uppercase', ls: -0.01, stroke: null, shadow: { x: 0, y: 4, blur: 18, color: [0, 0, 0, 0.5] }, align: 'left', valign: 'flex-end', lh: 1.05 },
    { name: 'Warm gold', color: '#f5c451', weight: 600, tf: 'none', ls: 0, stroke: null, shadow: { x: 0, y: 2, blur: 14, color: [0, 0, 0, 0.55] } },
    { name: 'Cool cyan', color: '#67e8f9', weight: 600, tf: 'none', ls: 0, stroke: null, shadow: { x: 0, y: 0, blur: 30, color: [103, 232, 249, 0.55] } },
    { name: 'Wide caps', color: '#ffffff', weight: 500, tf: 'uppercase', ls: 0.18, stroke: null, shadow: null },
    { name: 'Soft glow', color: '#ffffff', weight: 500, tf: 'none', ls: 0, stroke: null, shadow: { x: 0, y: 0, blur: 34, color: [255, 255, 255, 0.45] } },
    { name: 'Manual', color: '#ffffff', weight: 600, tf: 'none', ls: 0, stroke: null, shadow: null }
  ]

  for (const look of looks) {
    const button = rig.pane.locator(`button[title^="${look.name} — "]`)
    await drive(
      () => button.click(),
      (l) => {
        expect(l.style.color).toBe(look.color)
        expect(l.style.fontWeight).toBe(look.weight)
        expect(l.style.textTransform).toBe(look.tf)
        expect(l.style.letterSpacing).toBe(look.ls)
        expect(l.style.stroke?.width ?? null).toBe(look.stroke?.width ?? null)
        expect(l.style.shadow === null).toBe(look.shadow === null)
        if (look.font) expect(l.style.fontFamily).toBe(look.font)
        if (look.align) expect(l.style.align).toBe(look.align)
        if (look.lh) expect(l.style.lineHeight).toBe(look.lh)
      },
      (p) => {
        const c = rgba(p.box.color)
        if (look.color === 'transparent') expect(c[3]).toBe(0)
        else expect(c).toEqual([...hexRgb(look.color), 1])
        expect(p.box.fontWeight).toBe(String(look.weight))
        expect(p.box.textTransform).toBe(look.tf)
        near(p.leaf!.letterSpacing, look.ls * p.leaf!.fontSize, 0.6)
        if (look.stroke) {
          near(parseFloat(p.box.webkitTextStrokeWidth), look.stroke.width * p.unit, 0.05)
          expect(rgba(p.box.webkitTextStrokeColor)).toEqual(look.stroke.color)
        } else {
          expect(parseFloat(p.box.webkitTextStrokeWidth) || 0).toBe(0)
        }
        const sh = shadowOf(p.box.textShadow)
        if (!look.shadow) expect(sh).toBeNull()
        else {
          expect(sh).not.toBeNull()
          near(sh!.x, look.shadow.x * p.unit, 0.05)
          near(sh!.y, look.shadow.y * p.unit, 0.05)
          near(sh!.blur, look.shadow.blur * p.unit, 0.05)
          expect(sh!.color.slice(0, 3)).toEqual(look.shadow.color.slice(0, 3))
          near(sh!.color[3], look.shadow.color[3], 0.01)
        }
        if (look.font) expect(p.box.fontFamily).toContain(look.font)
        if (look.align) expect(p.box.textAlign).toBe(look.align)
        if (look.valign) expect(p.box.justifyContent).toBe(look.valign)
        if (look.lh) near(p.leaf!.lineHeight, p.leaf!.fontSize * look.lh, 0.6)
      }
    )
    // The look that matches the saved style is the one lit.
    if (look.name !== 'Manual') await expect(button).toHaveClass(/lookBtnOn/)
  }

  // Manual clears the stroke, glow and case, and leaves the alignment and the font.
  // Put the box back the way the next tests expect it.
  await drive(
    () => rig.pane.locator('button[title="Align center"]').click(),
    (l) => expect(l.style.align).toBe('center'),
    (p) => expect(p.box.textAlign).toBe('center')
  )
  await drive(
    () => rig.pane.locator('button[title="Align middle"]').click(),
    (l) => expect(l.style.verticalAlign).toBe('middle'),
    (p) => expect(p.box.justifyContent).toBe('center')
  )
  await drive(
    () => rig.pane.locator('select[title="Font family"]').selectOption('Geist').then(() => undefined),
    (l) => expect(l.style.fontFamily).toBe('Geist'),
    (p) => expect(p.box.fontFamily).toContain('Geist')
  )
  await rig.pane.getByLabel('Line height', { exact: true }).fill('1.2')
  await rig.push()
})

/* ------------------------------------------------------------------ timer */

const TIMER_ITEM = `${P}-timer`
const TM = `${P}-tm1`

const timerState = (): Promise<TimerState> => invoke<TimerState>(rig.page, 'timer:state')

test('timer: format, name, visibility, end and overrun', async () => {
  test.setTimeout(420_000)
  await rig.putItem(TIMER_ITEM, `${P} Timer`, [slideOf(`${P}-ts0`, [timerLayer(TM)])])
  await rig.openEditor(TIMER_ITEM)
  await rig.select(TM)

  // A stopped clock at 2:05, so the digits do not move under the assertions.
  await invoke(rig.page, 'timer:pause')
  await invoke(rig.page, 'timer:set', { mode: 'countdown', duration: 125, autoPlay: false, allowOverrun: true, useDurations: true })
  expect((await timerState()).remaining).toBe(125)
  await expect.poll(async () => (await rig.onCanvas(TM)).timer?.text).toBe('2:05')

  // A timer is one line at its size: it has nothing to fit and no list.
  await expect(rig.select_(/^Autofit/)).toHaveCount(0)
  await expect(rig.pane.getByRole('button', { name: 'Bullets', exact: true })).toHaveCount(0)

  // Time format.
  const format = rig.pane.locator('select[title="Time format"]')
  await drive<TimerLayer>(
    () => format.selectOption('hms').then(() => undefined),
    (l) => expect(l.format).toBe('hms'),
    (p) => expect(p.timer!.text).toBe('00:02:05'),
    TM
  )
  await drive<TimerLayer>(
    () => format.selectOption('ms').then(() => undefined),
    (l) => expect(l.format).toBe('ms'),
    (p) => expect(p.timer!.text).toBe('2:05'),
    TM
  )

  // Hide when the timer is inactive: a stopped clock paints nothing at all.
  const hideIdle = rig.pane.getByLabel('Hide when timer is inactive')
  await drive<TimerLayer>(
    () => hideIdle.check(),
    (l) => expect(l.hideWhenInactive).toBe(true),
    (p) => expect(p.timer).toBeNull(),
    TM
  )
  await drive<TimerLayer>(
    () => hideIdle.uncheck(),
    (l) => expect(l.hideWhenInactive).toBe(false),
    (p) => expect(p.timer!.text).toBe('2:05'),
    TM
  )

  // The Text inspector's own controls act on the digits: the family, the alignment, the size, the tracking and the colour.
  await drive<TimerLayer>(
    () => rig.pane.locator('select[title="Font family"]').selectOption('Georgia').then(() => undefined),
    (l) => expect(l.style.fontFamily).toBe('Georgia'),
    (p) => expect(p.box.fontFamily).toContain('Georgia'),
    TM
  )
  for (const [title, value, items] of [
    ['Align left', 'left', 'flex-start'],
    ['Align right', 'right', 'flex-end'],
    ['Align center', 'center', 'center']
  ] as const) {
    await drive<TimerLayer>(
      () => rig.pane.locator(`button[title="${title}"]`).click(),
      (l) => expect(l.style.align).toBe(value),
      (p) => expect(p.timer!.alignItems).toBe(items),
      TM
    )
  }
  const size = rig.pane.getByLabel('Font size', { exact: true })
  await drive<TimerLayer>(
    () => rig.type(size, '150'),
    (l) => expect(l.style.fontSize).toBe(150),
    (p) => near(p.timer!.digitSize, 150 * p.unit, 0.6),
    TM
  )
  await drive<TimerLayer>(
    () => rig.type(rig.pane.getByLabel('Tracking', { exact: true }), '0.1'),
    (l) => expect(l.style.letterSpacing).toBe(0.1),
    // The gap is in ems of the digits, not of the box around them.
    (p) => near(p.timer!.letterSpacing, 0.1 * p.timer!.digitSize, 0.6),
    TM
  )
  await drive<TimerLayer>(
    () => rig.pane.locator('input[type="color"][title="Text color"]').fill('#22cc88'),
    (l) => expect(l.style.color).toBe('#22cc88'),
    (p) => expect(rgba(p.box.color)).toEqual([34, 204, 136, 1]),
    TM
  )
  await drive<TimerLayer>(
    () => rig.pane.locator('input[type="color"][title="Text color"]').fill('#ffffff'),
    (l) => expect(l.style.color).toBe('#ffffff'),
    (p) => expect(rgba(p.box.color)).toEqual([255, 255, 255, 1]),
    TM
  )
  await rig.type(rig.pane.getByLabel('Tracking', { exact: true }), '0')

  // When the timer ends: a clock at zero shows 0:00, or nothing.
  await invoke(rig.page, 'timer:set', { duration: 0 })
  await expect.poll(async () => (await rig.onCanvas(TM)).timer?.text).toBe('0:00')
  const onEnd = rig.select_(/^When timer ends/)
  await drive<TimerLayer>(
    () => onEnd.selectOption('hide').then(() => undefined),
    (l) => expect(l.onEnd).toBe('hide'),
    (p) => expect(p.timer!.text).toBe(''),
    TM
  )
  await drive<TimerLayer>(
    () => onEnd.selectOption('zero').then(() => undefined),
    (l) => expect(l.onEnd).toBe('zero'),
    (p) => expect(p.timer!.text).toBe('0:00'),
    TM
  )

  // A running session: its name above the digits, at a fraction of their size, and a timer that shows while it runs.
  const at = Date.now()
  const schedule: Schedule = {
    id: `${P}-schedule`,
    name: `${P} schedule`,
    sessions: [
      { id: `${P}-welcome`, name: 'Welcome', duration: 600, triggered: false },
      { id: `${P}-short`, name: 'Short', duration: 2, triggered: false }
    ],
    createdAt: at,
    updatedAt: at
  }
  // The desk's own path: saved to the library, held by the store (the editor names the session from it) and given to the clock.
  await rig.store('saveSchedule', schedule)
  await invoke(rig.page, 'timer:set', { autoPlay: false, allowOverrun: true, useDurations: true })
  await invoke(rig.page, 'timer:startSession', `${P}-welcome`)
  await expect.poll(async () => (await timerState()).running).toBe(true)
  const clock = /^\d+:\d\d$/

  const name = rig.pane.getByLabel('Show session name')
  await drive<TimerLayer>(
    () => name.check(),
    (l) => expect(l.showSessionName).toBe(true),
    (p) => {
      expect(p.timer!.label).toBe('Welcome')
      expect(p.timer!.text).toMatch(clock)
      near(p.timer!.labelSize, p.timer!.digitSize * 0.18, 0.6)
    },
    TM
  )
  await drive<TimerLayer>(
    () => name.uncheck(),
    (l) => expect(l.showSessionName).toBe(false),
    (p) => expect(p.timer!.label).toBeNull(),
    TM
  )

  // Hide when inactive follows the clock live: it shows while the clock runs and goes when it stops.
  await drive<TimerLayer>(
    () => hideIdle.check(),
    (l) => expect(l.hideWhenInactive).toBe(true),
    (p) => expect(p.timer!.text).toMatch(clock),
    TM
  )
  await invoke(rig.page, 'timer:pause')
  await expect.poll(async () => (await rig.onCanvas(TM)).timer).toBeNull()
  await expect.poll(async () => (await rig.onOutput(TM)).timer).toBeNull()
  await invoke(rig.page, 'timer:start')
  await expect.poll(async () => (await rig.onCanvas(TM)).timer?.text).toMatch(clock)
  await expect.poll(async () => (await rig.onOutput(TM)).timer?.text).toMatch(clock)
  await drive<TimerLayer>(
    () => hideIdle.uncheck(),
    (l) => expect(l.hideWhenInactive).toBe(false),
    (p) => expect(p.timer!.text).toMatch(clock),
    TM
  )

  // Past zero the clock reads negative and the overrun choice takes over.
  await invoke(rig.page, 'timer:startSession', `${P}-short`)
  await expect.poll(async () => (await timerState()).remaining, { timeout: 15_000 }).toBeLessThan(0)
  const overrun = rig.select_(/^On overrun/)
  await drive<TimerLayer>(
    () => overrun.selectOption('color').then(() => undefined),
    (l) => expect(l.onOverrun).toBe('color'),
    (p) => {
      expect(p.timer!.text).toMatch(/^-\d+:\d\d$/)
      expect(rgba(p.box.color)).toEqual([229, 72, 77, 1])
      expect(p.timer!.blink).toBe(false)
    },
    TM
  )
  await drive<TimerLayer>(
    () => format.selectOption('hms').then(() => undefined),
    (l) => expect(l.format).toBe('hms'),
    (p) => expect(p.timer!.text).toMatch(/^-\d\d:\d\d:\d\d$/),
    TM
  )
  await drive<TimerLayer>(
    () => overrun.selectOption('blink').then(() => undefined),
    (l) => expect(l.onOverrun).toBe('blink'),
    (p) => {
      expect(p.timer!.blink).toBe(true)
      // Blinking keeps the layer's own colour.
      expect(rgba(p.box.color)).toEqual([255, 255, 255, 1])
    },
    TM
  )

  await invoke(rig.page, 'timer:pause')
  await invoke(rig.page, 'timer:reset')
})

/* -------------------------------------------------------------- scrolling */

const SCROLL_ITEM = `${P}-scroll`
const SC = `${P}-sc1`

test('scrolling text: direction, speed, start, feather, repeat, gap and line returns', async () => {
  test.setTimeout(480_000)
  await rig.putItem(SCROLL_ITEM, `${P} Scroll`, [
    slideOf(`${P}-ss0`, [textLayer(SC, 'Hi all\nwelcome', { fontSize: 80 })])
  ])
  await rig.openEditor(SCROLL_ITEM)
  await rig.select(SC)

  const scrolling = rig.pane.getByLabel('Scrolling', { exact: true })
  /** How many copies the plan lays out: the box over one copy and one gap, rounded up, and two more. */
  const copiesFor = (p: LayerProbe, gap: number): number => {
    const sideways = p.scroll!.direction === 'left' || p.scroll!.direction === 'right'
    const length = (sideways ? p.scroll!.copyW : p.scroll!.copyH) / p.unit
    return Math.ceil((sideways ? 1440 : 540) / (length + gap)) + 2
  }
  const moves = (p: LayerProbe, where: 'canvas' | 'output'): void => {
    // The editor shows the words standing still; only an output moves them.
    if (where === 'output') expect(p.scroll!.animation).toMatch(/^asScroll/)
    else expect(p.scroll!.animation).toBe('none')
  }

  // Turning it on: a left-running ticker that repeats, with the line break replaced by a bullet.
  await drive(
    () => scrolling.check(),
    (l) =>
      expect(l.scroll).toMatchObject({
        enabled: true,
        direction: 'left',
        speed: 120,
        start: 'auto',
        repeat: true,
        gap: 200,
        joinLines: true,
        separator: '•',
        featherStart: 0,
        featherEnd: 0
      }),
    (p, where) => {
      expect(p.scroll!.direction).toBe('left')
      expect(p.scroll!.text).toBe('Hi all • welcome')
      expect(p.scroll!.copies).toBe(copiesFor(p, 200))
      near(p.scroll!.gap, 200 * p.unit, 0.05)
      expect(p.scroll!.mask).toBe('none')
      moves(p, where)
      if (where === 'output') expect(p.scroll!.entrance).toMatch(/^asScroll/)
    },
    SC
  )

  // Direction. Up and down keep the lines and measure down the box; left and right make one line.
  for (const [name, dir] of [
    ['Right', 'right'],
    ['Up', 'up'],
    ['Down', 'down'],
    ['Left', 'left']
  ] as const) {
    const vertical = dir === 'up' || dir === 'down'
    await drive(
      () => rig.pane.getByRole('button', { name, exact: true }).click(),
      (l) => expect(l.scroll!.direction).toBe(dir),
      (p) => {
        expect(p.scroll!.direction).toBe(dir)
        expect(p.scroll!.text).toBe(vertical ? 'Hi all\nwelcome' : 'Hi all • welcome')
        expect(p.scroll!.copies).toBe(copiesFor(p, 200))
      },
      SC
    )
    await expect(rig.pane.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
    // The feather fields name the ends along the way the words move; line returns only mean something sideways.
    await expect(rig.pane.getByLabel(vertical ? 'Feather top' : 'Feather left', { exact: true })).toHaveCount(1)
    await expect(rig.pane.getByLabel(vertical ? 'Feather left' : 'Feather top', { exact: true })).toHaveCount(0)
    await expect(rig.pane.getByLabel('Replace line returns')).toHaveCount(vertical ? 0 : 1)
  }

  // Speed: the loop takes one copy and one gap, over the speed.
  const speed = rig.pane.getByLabel('Speed', { exact: true })
  const loopSeconds = (p: LayerProbe, rate: number, gap = 200): number =>
    (p.scroll!.copyW / p.unit + gap) / rate
  await drive(
    () => speed.fill('300'),
    (l) => expect(l.scroll!.speed).toBe(300),
    (p, where) => {
      if (where === 'output') near(p.scroll!.seconds, loopSeconds(p, 300), 0.01)
    },
    SC
  )
  await drive(
    () => speed.fill('120'),
    (l) => expect(l.scroll!.speed).toBe(120),
    (p, where) => {
      if (where === 'output') near(p.scroll!.seconds, loopSeconds(p, 120), 0.01)
    },
    SC
  )

  // Start: on screen means no run-up from off screen.
  const start = rig.select_(/^Start/)
  await drive(
    () => start.selectOption('visible').then(() => undefined),
    (l) => expect(l.scroll!.start).toBe('visible'),
    (p, where) => {
      if (where === 'output') expect(p.scroll!.entrance).toBe('none')
    },
    SC
  )
  await drive(
    () => start.selectOption('auto').then(() => undefined),
    (l) => expect(l.scroll!.start).toBe('auto'),
    (p, where) => {
      if (where === 'output') expect(p.scroll!.entrance).toMatch(/^asScroll/)
    },
    SC
  )

  // Feather: a percent of the box at each end, a fade, and no more than half.
  const left = rig.pane.getByLabel('Feather left', { exact: true })
  const right = rig.pane.getByLabel('Feather right', { exact: true })
  await drive(
    () => rig.type(left, '10'),
    async (l) => expect(l.scroll!.featherStart).toBe(10),
    (p) => expect(p.scroll!.mask).toContain('rgb(0, 0, 0) 10%'),
    SC
  )
  await drive(
    () => rig.type(right, '20'),
    (l) => expect(l.scroll).toMatchObject({ featherStart: 10, featherEnd: 20 }),
    (p) => {
      expect(p.scroll!.mask).toContain('to right')
      expect(p.scroll!.mask).toContain('rgb(0, 0, 0) 10%')
      expect(p.scroll!.mask).toContain('rgb(0, 0, 0) 80%')
    },
    SC
  )
  await drive(
    () => rig.type(left, '80'),
    (l) => expect(l.scroll!.featherStart).toBe(50),
    (p) => expect(p.scroll!.mask).toContain('rgb(0, 0, 0) 50%'),
    SC
  )
  await expect(left).toHaveValue('50')
  await rig.type(left, '0')
  await drive(
    () => rig.type(right, '0'),
    (l) => expect(l.scroll).toMatchObject({ featherStart: 0, featherEnd: 0 }),
    (p) => expect(p.scroll!.mask).toBe('none'),
    SC
  )

  // Line returns and the separator between lines.
  const join = rig.pane.getByLabel('Replace line returns')
  const separator = rig.pane.getByLabel('Separator', { exact: true })
  await drive(
    () => rig.type(separator, '|'),
    (l) => expect(l.scroll!.separator).toBe('|'),
    (p) => expect(p.scroll!.text).toBe('Hi all | welcome'),
    SC
  )
  await drive(
    () => join.uncheck(),
    (l) => expect(l.scroll!.joinLines).toBe(false),
    (p) => expect(p.scroll!.text).toBe('Hi all welcome'),
    SC
  )
  await expect(separator).toBeDisabled()
  await drive(
    () => join.check(),
    (l) => expect(l.scroll!.joinLines).toBe(true),
    (p) => expect(p.scroll!.text).toBe('Hi all | welcome'),
    SC
  )
  await rig.type(separator, '•')

  // Gap, and what it is limited to.
  const gap = rig.pane.getByLabel('Gap', { exact: true })
  await drive(
    () => rig.type(gap, '1000'),
    (l) => expect(l.scroll!.gap).toBe(1000),
    (p) => {
      near(p.scroll!.gap, 1000 * p.unit, 0.05)
      expect(p.scroll!.copies).toBe(copiesFor(p, 1000))
    },
    SC
  )
  await drive(
    () => rig.type(gap, '5000'),
    (l) => expect(l.scroll!.gap).toBe(2000),
    (p) => near(p.scroll!.gap, 2000 * p.unit, 0.05),
    SC
  )
  await expect(gap).toHaveValue('2000')

  // Repeat off: one pass across the box, with no gap to set.
  const repeat = rig.pane.getByLabel('Repeat', { exact: true })
  await drive(
    () => repeat.uncheck(),
    (l) => expect(l.scroll!.repeat).toBe(false),
    (p, where) => {
      expect(p.scroll!.copies).toBe(1)
      if (where === 'output') {
        expect(p.scroll!.entrance).toBe('none')
        // Across the box and out the other side: the box and one copy, over the speed.
        near(p.scroll!.seconds, (1440 + p.scroll!.copyW / p.unit) / 120, 0.01)
      }
    },
    SC
  )
  await expect(gap).toBeDisabled()
  await drive(
    () => repeat.check(),
    (l) => expect(l.scroll!.repeat).toBe(true),
    (p) => expect(p.scroll!.copies).toBe(copiesFor(p, 2000)),
    SC
  )
  await expect(gap).toBeEnabled()
  await rig.type(gap, '200')

  // Off keeps the settings: the words stand as ordinary text, and turning it back on brings the ticker back as it was.
  await rig.pane.getByRole('button', { name: 'Right', exact: true }).click()
  await speed.fill('250')
  await drive(
    () => scrolling.uncheck(),
    (l) => expect(l.scroll).toMatchObject({ enabled: false, direction: 'right', speed: 250 }),
    (p) => {
      expect(p.scroll).toBeNull()
      expect(p.leaf!.text).toBe('Hi all\nwelcome')
    },
    SC
  )
  await drive(
    () => scrolling.check(),
    (l) => expect(l.scroll).toMatchObject({ enabled: true, direction: 'right', speed: 250 }),
    (p) => expect(p.scroll!.direction).toBe('right'),
    SC
  )
})
