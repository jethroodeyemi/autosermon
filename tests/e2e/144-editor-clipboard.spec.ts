/**
 * One clipboard for every editor.
 *
 * Asked for from the desk, to build a new theme from pieces of others: a
 * layer copied in one theme pastes into another, a prop, a message theme or
 * a slide — after the editor it came from has closed — and a text box goes
 * between a stage layout and a theme both ways. A layer dragged from the
 * layer list onto another theme in the rail is copied there, and so is a
 * stage object dragged onto another layout.
 *
 * Driven through the real menus, keys and drags, and asserted against what
 * the editors hold and what Save writes.
 */
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, Prop, Slide, StageLayout, StageObject, Theme } from '../../src/shared/types'
import { CANVAS } from './editor-kit'

let h: Harness
const P = 'e144'

const shape = (id: string, name: string, fill: string): Layer =>
  ({
    id,
    kind: 'shape',
    name,
    rect: { x: 100, y: 820, w: 1720, h: 200 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill,
    stroke: null,
    radius: 24
  }) as Layer

const slideTheme = (id: string, name: string, layers: Layer[]): Theme => {
  const now = Date.now()
  return {
    id,
    name,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle(),
    layers,
    sampleText: name,
    createdAt: now,
    updatedAt: now
  }
}

const slideOf = (id: string, layers: Layer[]): Slide => ({
  id: `${id}-slide`,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers
})

const stageText = (id: string, text: string, x: number): StageObject =>
  ({
    id,
    kind: 'text',
    rect: { x, y: 120, w: 600, h: 160 },
    style: defaultTextStyle({ fontSize: 60, color: '#ffcc00' }),
    text,
    visible: true
  }) as StageObject

const stageLayout = (id: string, name: string, objects: StageObject[]): StageLayout => {
  const now = Date.now()
  return { id, name, background: '#000000', objects, createdAt: now, updatedAt: now } as StageLayout
}

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
/** A menu entry by its label, whatever shortcut is written beside it ("Copy Ctrl+C", "Copy ⌘C"). */
const menuItem = (name: string): Locator =>
  h.page.getByRole('menuitem', { name: new RegExp(`^${name}( (Ctrl|Cmd|Shift|Alt|⌘|⌥|⇧)\\S*)?$`) }).first()
const slideEditor = (label: string): Locator => h.page.locator(`[data-screen-label="${label}"]`)
const layerRow = (editor: Locator, name: string): Locator => editor.locator('[data-editor-layer]').filter({ hasText: name }).first()
const stageEditor = (): Locator => h.page.locator('[data-stage-editor]')

const closeSlideEditor = async (label: string, discard = true): Promise<void> => {
  const editor = slideEditor(label)
  if ((await editor.count()) === 0) return
  const unsaved = (await editor.getByText('Unsaved changes', { exact: true }).count()) > 0
  await editor.getByRole('button', { name: 'Close', exact: true }).click()
  if (unsaved && discard) {
    await h.page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard and close', exact: true }).click()
  }
  await expect(editor).toHaveCount(0)
}

test.beforeAll(async () => {
  h = await launch()
  await h.page.evaluate(
    async (themes) => {
      const s = (window as unknown as Win).__STORE__.getState()
      for (const t of themes) await (s.saveTheme as (t: Theme) => Promise<void>)(t)
    },
    [slideTheme(`${P}-a`, `${P} Theme A`, [shape(`${P}-bar`, `${P} bar`, '#c03030')]), slideTheme(`${P}-b`, `${P} Theme B`, [])]
  )
  const now = Date.now()
  await invoke(h.page, 'props:save', { id: `${P}-prop`, name: `${P} Prop`, slide: slideOf(`${P}-prop`, []), createdAt: now, updatedAt: now } as Prop)
  await invoke(h.page, 'library:saveStageLayout', stageLayout(`${P}-s1`, `${P} Stage one`, [stageText(`${P}-alpha`, 'Alpha words', 100)]))
  await invoke(h.page, 'library:saveStageLayout', stageLayout(`${P}-s2`, `${P} Stage two`, []))
  await expect.poll(async () => (await snapshot()).themes.some((t) => t.id === `${P}-b`)).toBe(true)
})

test.afterAll(async () => {
  await h?.close()
})

test('a layer copied in one theme pastes into a prop, after the theme editor has closed', async () => {
  await store('openThemeEditor', `${P}-a`)
  let editor = slideEditor('Slide editor')
  await expect(layerRow(editor, `${P} bar`)).toBeVisible()
  await layerRow(editor, `${P} bar`).click({ button: 'right' })
  // No Copy to menu: the clipboard does it.
  await expect(h.page.getByRole('menuitem', { name: 'Copy to' })).toHaveCount(0)
  await menuItem('Copy').click()
  await closeSlideEditor('Slide editor')

  await store('openOverlayEditor', 'prop', `${P}-prop`)
  editor = slideEditor('Props editor')
  await expect(editor).toBeVisible()
  await expect(editor.getByText(`${P} Prop`, { exact: true }).first()).toBeVisible()
  await editor.locator(CANVAS).first().click({ button: 'right', position: { x: 20, y: 20 } })
  await menuItem('Paste').click()
  await expect(layerRow(editor, `${P} bar`)).toBeVisible()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === `${P}-prop`)?.slide.layers.map((l) => l.name))
    .toContain(`${P} bar`)
  const pasted = (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === `${P}-prop`)!.slide.layers.find((l) => l.name === `${P} bar`)!
  // A copy: its own id, the original's look and place.
  expect(pasted.id).not.toBe(`${P}-bar`)
  expect(pasted).toMatchObject({ kind: 'shape', fill: '#c03030', radius: 24, rect: { x: 100, y: 820, w: 1720, h: 200 } })
  await closeSlideEditor('Props editor')
})

test('a layer dragged from the layer list onto another theme is copied there, and the editor goes to it', async () => {
  await store('openThemeEditor', `${P}-a`)
  const editor = slideEditor('Slide editor')
  const target = editor.locator(`[data-editor-entry="${P}-b"]`)
  await expect(target).toBeVisible()
  await layerRow(editor, `${P} bar`).dragTo(target)
  await expect(target).toHaveAttribute('aria-current', 'true')
  await expect(layerRow(editor, `${P} bar`)).toBeVisible()
  await expect(layerRow(editor, `${P} bar`)).toHaveAttribute('data-selected', 'true')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await snapshot()).themes.find((t) => t.id === `${P}-b`)?.layers.map((l) => l.name)).toContain(`${P} bar`)
  // The one it came from is as it was.
  expect((await snapshot()).themes.find((t) => t.id === `${P}-a`)!.layers.map((l) => l.name)).toEqual([`${P} bar`])
  await closeSlideEditor('Slide editor')
})

test('a stage layout’s text box pastes into a theme, and a theme’s back into a stage layout', async () => {
  await store('openStageEditor', `${P}-s1`)
  const stage = stageEditor()
  const alpha = stage.locator(`[data-stage-object-row-id="${P}-alpha"]`)
  await expect(alpha).toBeVisible()
  await alpha.click({ button: 'right' })
  await expect(h.page.getByRole('menuitem', { name: 'Copy to' })).toHaveCount(0)
  await menuItem('Copy').click()
  await store('closeStageEditor')
  await expect(stage).toHaveCount(0)

  await store('openThemeEditor', `${P}-b`)
  const editor = slideEditor('Slide editor')
  await expect(editor).toBeVisible()
  await editor.locator(CANVAS).first().click({ button: 'right', position: { x: 20, y: 20 } })
  await menuItem('Paste').click()
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => (await snapshot()).themes.find((t) => t.id === `${P}-b`)?.layers.some((l) => l.kind === 'text' && (l as { text: string }).text === 'Alpha words'))
    .toBe(true)
  const words = (await snapshot()).themes.find((t) => t.id === `${P}-b`)!.layers.find((l) => l.kind === 'text' && (l as { text: string }).text === 'Alpha words')!
  expect(words.rect).toEqual({ x: 100, y: 120, w: 600, h: 160 })
  expect((words as { style: { color: string } }).style.color).toBe('#ffcc00')

  // And back: the theme's box onto the second stage layout, by the keys.
  await layerRow(editor, `${P} bar`).click()
  await h.page.keyboard.press('Control+c')
  await closeSlideEditor('Slide editor')
  await store('openStageEditor', `${P}-s2`)
  await expect(stage.locator('[data-stage-canvas]')).toBeVisible()
  await stage.locator('[data-stage-canvas]').click({ position: { x: 10, y: 10 } })
  await h.page.keyboard.press('Control+v')
  await expect(stage.locator('[data-stage-object-row-id]')).toHaveCount(1)
  await stage.getByRole('button', { name: /^Save/ }).first().click()
  await expect.poll(async () => (await snapshot()).stageLayouts.find((l) => l.id === `${P}-s2`)?.objects.length).toBe(1)
  const box = (await snapshot()).stageLayouts.find((l) => l.id === `${P}-s2`)!.objects[0]!
  // A shape becomes a box of its colour, with its corners.
  expect(box).toMatchObject({ kind: 'text', rect: { x: 100, y: 820, w: 1720, h: 200 }, radius: 24 })
  expect(box.style.boxBackground).toBe('#c03030')
})

test('a stage object dragged onto another layout is copied there', async () => {
  await store('openStageEditor', `${P}-s1`)
  const stage = stageEditor()
  const alpha = stage.locator(`[data-stage-object-row-id="${P}-alpha"]`)
  await expect(alpha).toBeVisible()
  const before = (await snapshot()).stageLayouts.find((l) => l.id === `${P}-s2`)?.objects.length ?? 0
  await alpha.dragTo(stage.locator(`[data-stage-layout="${P}-s2"]`))
  await expect(stage.locator(`[data-stage-layout="${P}-s2"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(stage.locator('[data-stage-object-row-id]')).toHaveCount(before + 1)
  await stage.getByRole('button', { name: /^Save/ }).first().click()
  await expect
    .poll(async () => (await snapshot()).stageLayouts.find((l) => l.id === `${P}-s2`)?.objects.some((o) => o.text === 'Alpha words'))
    .toBe(true)
  await store('closeStageEditor')
})

test('an editor opened on a prop that arrives a moment later takes it, rather than a blank page', async () => {
  /*
   * Seen on the Mac runner: the props editor opened before the window had the
   * prop, showed "Untitled prop" with no slides, and never caught up — a Save
   * there would have written an empty prop over it.
   */
  const id = `${P}-late`
  await store('openOverlayEditor', 'prop', id)
  const editor = slideEditor('Props editor')
  await expect(editor).toBeVisible()
  const now = Date.now()
  await invoke(h.page, 'props:save', { id, name: `${P} Late`, slide: slideOf(id, [shape(`${P}-late-bar`, `${P} late bar`, '#3060c0')]), createdAt: now, updatedAt: now } as Prop)
  await expect(editor.getByText(`${P} Late`, { exact: true }).first()).toBeVisible()
  await expect(layerRow(editor, `${P} late bar`)).toBeVisible()
  await expect(editor.getByText('Unsaved changes', { exact: true })).toHaveCount(0)
  await closeSlideEditor('Props editor')
})
