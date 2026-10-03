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
import {
  Rig,
  rgba,
  near,
  shapeLayer,
  slideOf,
  textLayer,
  type LayerProbe
} from './editor-kit'
import type { Layer, TextLayer } from '../../src/shared/types'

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
async function drive(
  act: () => Promise<void>,
  saved: (layer: TextLayer) => void,
  painted: (p: LayerProbe, where: 'canvas' | 'output') => void,
  id = T
): Promise<void> {
  await act()
  await expect(async () => painted(await rig.onCanvas(id), 'canvas')).toPass({ timeout: 5_000 })
  await rig.push()
  saved(await rig.savedLayer<TextLayer>(id))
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
