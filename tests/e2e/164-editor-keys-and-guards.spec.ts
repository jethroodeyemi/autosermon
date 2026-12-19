/**
 * The editors' keys, popovers and guards.
 *
 * Each of these did something other than what it showed: Escape on a
 * popover in the scripture theme editor closed the editor and its edits,
 * duplicating a theme opened the first of the list, a dragged slider made an
 * undo step per pixel, the theme's font list offered two fonts that drew as
 * Geist, the Bold, Italic and Underline keys the slide editor's tooltips name
 * did nothing, a slide copied in one editor was gone in the next, a prop
 * editor offered a slide transition no screen plays, a theme's text box
 * offered a Visibility the theme never kept, and closing the window over a
 * theme or stage layout's edits dropped them without asking.
 *
 * Driven the way an operator does it. Everything this spec writes carries
 * the prefix 164; the tests that end the app start their own copy of it.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { Rig, slideOf, textLayer, shapeLayer } from './editor-kit'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { DisplayLayout, Prop, StageLayout, StageObject, Theme } from '../../src/shared/types'

const P = '164'
const ITEM_A = `${P}-a`
const ITEM_B = `${P}-b`
const PROP = `${P}-prop`
const THEME = `${P}-theme`
const SECOND = `${P}-second`
const STAGE = `${P}-stage`

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }

const themeEditor = (page: Page): Locator => page.locator('[data-screen-label="Output theme editor"]')
const unsavedBadge = (page: Page): Locator => themeEditor(page).getByText('Unsaved', { exact: true })
const pressedTheme = (page: Page): Locator =>
  themeEditor(page).getByRole('complementary', { name: 'Themes' }).locator('button[aria-pressed="true"]')

async function store(page: Page, fn: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    async ([name, rest]) => await (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])),
    [fn, args] as const
  )
}

/** Keys go to the editor, not to whichever field or button an earlier step left focused. */
const blur = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))

async function openThemeEditor(page: Page): Promise<void> {
  await store(page, 'setOverlay', { layoutOpen: true })
  await expect(themeEditor(page)).toBeVisible()
  await blur(page)
}

/** Leaves the scripture theme editor with nothing kept. */
async function leaveThemeEditor(page: Page): Promise<void> {
  await store(page, 'setOverlay', { layoutOpen: false })
  await expect(themeEditor(page)).toHaveCount(0)
}

/** An edit the theme keeps: the selected box one step to the right. */
async function nudgeTheme(page: Page): Promise<void> {
  await blur(page)
  await page.keyboard.press('ArrowRight')
  await expect(unsavedBadge(page)).toBeVisible()
}

/* ------------------------------------------------------- in one app */

test.describe('in one app', () => {
  test.describe.configure({ mode: 'serial' })
  const rig = new Rig(P)

  test.beforeAll(async () => {
    await rig.start({ output: false })
    const page = rig.page
    await rig.putItem(ITEM_A, `${P} Item A`, [
      slideOf(`${P}-a0`, [textLayer(`${P}-a0-w`, 'line one of item A', { fontWeight: 400 })]),
      slideOf(`${P}-a1`, [textLayer(`${P}-a1-w`, 'line two of item A')])
    ])
    await rig.putItem(ITEM_B, `${P} Item B`, [slideOf(`${P}-b0`, [textLayer(`${P}-b0-w`, 'line one of item B')])])
    const now = Date.now()
    await invoke(page, 'props:save', {
      id: PROP,
      name: `${P} Prop`,
      slide: slideOf(`${P}-prop-s`, [textLayer(`${P}-prop-w`, 'a prop line')]),
      createdAt: now,
      updatedAt: now
    } as Prop)
    const theme: Theme = {
      id: THEME,
      name: `${P} Theme`,
      system: false,
      active: true,
      background: { type: 'solid', value: '#202020' },
      textStyle: defaultTextStyle(),
      layers: [shapeLayer(`${P}-bar`, 'rectangle', { x: 100, y: 900, w: 1720, h: 60 })],
      sampleText: 'sample words',
      createdAt: now,
      updatedAt: now
    }
    await store(page, 'saveTheme', theme)
    // A second scripture theme, after the first in the rail.
    const first = (await invoke<LibrarySnapshot>(page, 'library:snapshot')).layouts.find((l) => l.target === 'scripture')!
    await invoke(page, 'library:saveLayout', { ...structuredClone(first), id: SECOND, name: `${P} Second` } as DisplayLayout)
    await store(page, 'refreshLibrary', ['layouts', 'themes', 'props'])
  })

  test.afterAll(async () => {
    const page = rig.h?.page
    if (page) {
      for (const l of (await invoke<LibrarySnapshot>(page, 'library:snapshot').catch(() => null))?.layouts ?? []) {
        if (l.id.startsWith(P) || l.name.startsWith(P)) await invoke(page, 'library:deleteLayout', l.id).catch(() => undefined)
      }
    }
    await rig.stop()
  })

  test('Escape on the Stroke popover closes the popover alone, and the theme’s edits stay', async () => {
    const page = rig.page
    await openThemeEditor(page)
    await nudgeTheme(page)
    await themeEditor(page).getByRole('button', { name: /^Stroke \/ outline/ }).click()
    const enabled = page.getByRole('checkbox', { name: 'Enabled' })
    await expect(enabled).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(enabled, 'Escape did not close the popover').toHaveCount(0)
    await expect(themeEditor(page), 'Escape for the popover closed the editor').toBeVisible()
    await expect(unsavedBadge(page), 'the edits went with the popover').toBeVisible()
    await expect.poll(() => storeState<string[]>(page, 'unsavedWork')).toContain('layout-editor')
    await leaveThemeEditor(page)
  })

  test('Escape on the palette over the theme editor closes the palette alone', async () => {
    const page = rig.page
    await openThemeEditor(page)
    await nudgeTheme(page)
    await store(page, 'setOverlay', { searchOpen: true })
    await expect.poll(() => storeState<boolean>(page, 'searchOpen')).toBe(true)
    await blur(page)
    await page.keyboard.press('Escape')
    await expect.poll(() => storeState<boolean>(page, 'searchOpen'), 'Escape did not close the palette').toBe(false)
    await expect(themeEditor(page)).toBeVisible()
    await expect(unsavedBadge(page)).toBeVisible()
    await leaveThemeEditor(page)
  })

  test('+ on a theme that is not the first opens the copy, with the changes made to it', async () => {
    const page = rig.page
    await openThemeEditor(page)
    const rail = themeEditor(page).getByRole('complementary', { name: 'Themes' })
    await rail.locator(`button[aria-pressed][title="${P} Second"]`).click()
    await expect(pressedTheme(page)).toHaveAttribute('title', `${P} Second`)
    await nudgeTheme(page)

    await rail.locator('button[title="Duplicate theme"]').click()
    await expect(pressedTheme(page), 'the editor went to another theme than the copy').toHaveAttribute('title', `${P} Second copy`)
    await expect(unsavedBadge(page), 'the copy was saved with the changes, so nothing is unsaved').toHaveCount(0)

    const layouts = (await invoke<LibrarySnapshot>(page, 'library:snapshot')).layouts
    const second = layouts.find((l) => l.id === SECOND)!
    const copy = layouts.find((l) => l.name === `${P} Second copy`)!
    const x = (l: DisplayLayout): number => l.regions.find((r) => r.kind === 'scripture')!.rect.x
    expect(copy, 'the copy was not saved').toBeTruthy()
    expect(x(copy), 'the copy did not take the change').toBeCloseTo(Math.min(100 - second.regions.find((r) => r.kind === 'scripture')!.rect.w, x(second) + 1))
    await leaveThemeEditor(page)
  })

  test('one Ctrl+Z undoes a whole run of the Dim slider, with the slider still in focus', async () => {
    const page = rig.page
    await openThemeEditor(page)
    await themeEditor(page).getByRole('tab', { name: 'Media', exact: true }).click()
    const dim = themeEditor(page).locator('input[type="range"][title="Background dim"]')
    await expect(dim).toHaveValue('0')
    await dim.focus()
    for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight')
    await expect(dim).toHaveValue('10')

    await page.keyboard.press('ControlOrMeta+z')
    await expect(dim, 'Ctrl+Z took back one step of the slider, or nothing').toHaveValue('0')
    // The picture background before it is one step further back.
    await expect(themeEditor(page).getByRole('tab', { name: 'Media', exact: true })).toHaveAttribute('aria-selected', 'true')
    await leaveThemeEditor(page)
  })

  test('the scripture theme offers the slide editor’s fonts, all of which draw', async () => {
    const page = rig.page
    await openThemeEditor(page)
    const fonts = await themeEditor(page)
      .locator('select[title="Font family"] option')
      .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value))
    for (const name of ['Geist', 'Inter', 'Anton', 'Playfair Display', 'Georgia']) expect(fonts).toContain(name)
    expect(fonts).not.toContain('Poppins')
    expect(fonts).not.toContain('System UI')
    await leaveThemeEditor(page)
  })

  test('Ctrl+B, Ctrl+I and Ctrl+U style the selected text box, as the buttons’ tooltips say', async () => {
    await rig.openEditor(ITEM_A)
    await rig.select(`${P}-a0-w`)
    await rig.page.keyboard.press('ControlOrMeta+b')
    await rig.page.keyboard.press('ControlOrMeta+i')
    await rig.page.keyboard.press('ControlOrMeta+u')
    await rig.save()
    expect((await rig.savedLayer<ReturnType<typeof textLayer>>(`${P}-a0-w`)).style).toMatchObject({
      fontWeight: 700,
      italic: true,
      underline: true
    })

    await rig.page.keyboard.press('ControlOrMeta+b')
    await rig.save()
    expect((await rig.savedLayer<ReturnType<typeof textLayer>>(`${P}-a0-w`)).style.fontWeight).toBe(400)
    await rig.closeEditor()
  })

  test('a slide copied in one item’s editor pastes into another’s after the first has closed', async () => {
    const page = rig.page
    await rig.openEditor(ITEM_A, 1)
    const editor = page.locator('[data-screen-label="Slide editor"]')
    // Nothing picked: Ctrl+C takes the whole slide.
    await blur(page)
    await page.keyboard.press('ControlOrMeta+c')
    await expect(page.getByText('Slide copied', { exact: true }).first()).toBeVisible()
    await rig.closeEditor()

    await rig.openEditor(ITEM_B)
    await expect(editor.locator('[data-editor-slide]')).toHaveCount(1)
    await blur(page)
    await page.keyboard.press('ControlOrMeta+v')
    await expect(editor.locator('[data-editor-slide]'), 'the copied slide went with the editor it was copied in').toHaveCount(2)
    await rig.closeEditor()
  })

  test('a prop editor copies no slide and offers no slide transition, which a prop never plays', async () => {
    const page = rig.page
    await store(page, 'openOverlayEditor', 'prop', PROP)
    const editor = page.locator('[data-screen-label="Props editor"]')
    await expect(editor).toBeVisible()
    // The toast of the copy in the test before has gone, so the check below is not blind.
    await expect(page.getByText('Slide copied', { exact: true })).toHaveCount(0, { timeout: 15_000 })
    await blur(page)
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForTimeout(400)
    await expect(page.getByText('Slide copied', { exact: true }), 'a prop said it copied a slide that cannot be pasted').toHaveCount(0)

    await editor.getByRole('button', { name: 'Animations', exact: true }).click()
    await expect(editor.getByText('Layer animations', { exact: true })).toBeVisible()
    await expect(editor.getByText('Slide transition', { exact: true })).toHaveCount(0)
    await expect(editor.getByLabel('Transition duration')).toHaveCount(0)
    await store(page, 'closeOverlayEditor')
    await expect(editor).toHaveCount(0)
  })

  test('a theme’s text box offers no Visibility or linked text, and its other layers keep Visibility', async () => {
    const page = rig.page
    await store(page, 'openThemeEditor', THEME)
    const editor = page.locator('[data-screen-label="Slide editor"]')
    const words = editor.locator(`[data-editor-layer="theme:${THEME}:text"] button[class*="layerMain"]`)
    await expect(words).toBeVisible()
    await words.click()
    await expect(editor.locator('select[title="Font family"]')).toBeVisible()
    await expect(editor.getByLabel('Linked text (shared across slides)')).toHaveCount(0)
    await editor.getByRole('button', { name: 'Layer', exact: true }).click()
    await expect(editor.getByLabel('Styles slides’ text of this name')).toBeVisible()
    await expect(editor.locator('[data-layer-visibility]'), 'a theme box offered a Visibility it cannot keep').toHaveCount(0)

    // The theme's bar has it, so the check above is not blind.
    await editor.locator('[data-editor-layer]').filter({ hasText: `${P}-bar` }).locator('button[class*="layerMain"]').click()
    await editor.getByRole('button', { name: 'Layer', exact: true }).click()
    await expect(editor.locator('[data-layer-visibility]')).toHaveCount(1)
    await rig.closeEditor()
  })
})

/* ------------------------------------------- leaving over unsaved edits */

const question = (page: Page): Locator => page.getByRole('dialog', { name: 'Discard unsaved changes?' })

/** Resolves with the exit code when the app goes, or 'running' if it is still there after `ms`. */
const exitWithin = (h: Harness, ms: number): Promise<number | null | 'running'> =>
  new Promise((done) => {
    const child = h.app.process()
    if (child.exitCode !== null) return done(child.exitCode)
    const timer = setTimeout(() => done('running'), ms)
    child.once('exit', (code) => {
      clearTimeout(timer)
      done(code)
    })
  })

const closeWindow = (page: Page): Promise<void> =>
  page
    .evaluate(() => void (window as unknown as { autosermon: Record<string, () => Promise<void>> }).autosermon['window:close']())
    .catch(() => undefined) // the window can be gone before it answers

test.describe('closing the window over a theme or a stage layout’s edits', () => {
  // A Mac's window closing leaves the app in its Dock, which is another question.
  test.skip(process.platform === 'darwin', 'a Mac app stays in the Dock when its window closes')

  test('the scripture theme editor asks first, and Cancel keeps the edits', async () => {
    const h = await launch()
    try {
      await openThemeEditor(h.page)
      await nudgeTheme(h.page)
      await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).toContain('layout-editor')

      await closeWindow(h.page)
      await expect(question(h.page), 'the window closed over the theme’s edits without asking').toBeVisible()
      expect(h.app.process().exitCode).toBeNull()
      await question(h.page).getByRole('button', { name: 'Cancel' }).click()
      await expect(question(h.page)).toHaveCount(0)
      await expect(unsavedBadge(h.page)).toBeVisible()

      await closeWindow(h.page)
      await expect(question(h.page)).toBeVisible()
      const gone = exitWithin(h, 20_000)
      await h.page.getByRole('button', { name: 'Discard and quit' }).click()
      expect(await gone, 'Discard and quit did not end the app').not.toBe('running')
    } finally {
      await h.close()
    }
  })

  test('the stage layout editor asks first, and a saved layout lets the window go', async () => {
    const h = await launch()
    try {
      const now = Date.now()
      const words = {
        id: `${P}-words`,
        kind: 'text',
        text: 'stage words',
        rect: { x: 100, y: 100, w: 600, h: 160 },
        style: defaultTextStyle(),
        visible: true
      } as StageObject
      await invoke(h.page, 'library:saveStageLayout', { id: STAGE, name: `${P} Stage`, background: '#000000', objects: [words], createdAt: now, updatedAt: now } as StageLayout)
      await store(h.page, 'refreshLibrary', ['stageLayouts'])
      await store(h.page, 'openStageEditor', STAGE, null)
      const editor = h.page.locator('[data-stage-editor]')
      await expect(editor.locator(`[data-stage-layout="${STAGE}"]`)).toHaveAttribute('aria-pressed', 'true')
      await editor.locator(`[data-stage-object-row-id="${P}-words"] button[title]`).last().click()
      await blur(h.page)
      await h.page.keyboard.press('ArrowRight')
      await expect(editor.getByText('Unsaved', { exact: true })).toBeVisible()
      await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).toContain('stage-editor')

      await closeWindow(h.page)
      await expect(question(h.page), 'the window closed over the layout’s edits without asking').toBeVisible()
      expect(h.app.process().exitCode).toBeNull()
      await question(h.page).getByRole('button', { name: 'Cancel' }).click()
      await expect(editor.getByText('Unsaved', { exact: true })).toBeVisible()

      // Saved, nothing is held, and closing goes straight through.
      await h.page.keyboard.press('ControlOrMeta+s')
      await expect(editor.getByText('Unsaved', { exact: true })).toHaveCount(0)
      await expect.poll(async () => (await storeState<string[]>(h.page, 'unsavedWork')).length).toBe(0)
      const gone = exitWithin(h, 20_000)
      await closeWindow(h.page)
      expect(await gone, 'closing with nothing unsaved did not quit').not.toBe('running')
    } finally {
      await h.close()
    }
  })
})
