/**
 * The editors' keys, popovers and guards.
 *
 * Each of these did something other than what it showed: Escape on the
 * palette over the theme editor closed the editor and its edits, duplicating
 * a theme opened the first of the list, the Bold, Italic and Underline keys
 * the slide editor's tooltips name did nothing, a slide copied in one editor
 * was gone in the next, a prop editor offered a slide transition no screen
 * plays, a theme's text box offered a Visibility the theme never kept, and
 * closing the window over a theme or stage layout's edits dropped them, where
 * it now saves them. A scripture theme is a theme (19 Dec), edited in the same
 * editor, so the theme editor's tests here are run on one.
 *
 * Driven the way an operator does it. Everything this spec writes carries
 * the prefix 164; the tests that end the app start their own copy of it.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { Rig, slideOf, textLayer, shapeLayer } from './editor-kit'
import { doneButton, moreButton, refuseSaves } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Prop, StageLayout, StageObject, Theme } from '../../src/shared/types'

const P = '164'
const ITEM_A = `${P}-a`
const ITEM_B = `${P}-b`
const PROP = `${P}-prop`
const THEME = `${P}-theme`
const SECOND = `${P}-second`
const STAGE = `${P}-stage`

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }

const themeEditor = (page: Page): Locator => page.locator('[data-screen-label="Slide editor"]')
const unsavedBadge = (page: Page): Locator => themeEditor(page).getByText('Unsaved changes', { exact: true })
/** The theme the editor is on: its row in the rail. */
const currentEntry = (page: Page): Locator => themeEditor(page).locator('[data-editor-entry][aria-current="true"]')
const themesOf = async (page: Page): Promise<Theme[]> => (await invoke<LibrarySnapshot>(page, 'library:snapshot')).themes

async function store(page: Page, fn: string, ...args: unknown[]): Promise<unknown> {
  return page.evaluate(
    async ([name, rest]) => await (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])),
    [fn, args] as const
  )
}

/** Keys go to the editor, not to whichever field or button an earlier step left focused. */
const blur = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined))

async function openThemeEditor(page: Page, id: string): Promise<void> {
  await store(page, 'openThemeEditor', id)
  await expect(themeEditor(page)).toBeVisible()
  await expect(currentEntry(page)).toHaveAttribute('data-editor-entry', id)
  await blur(page)
}

/** Leaves the theme editor with its edits let go: Discard changes, then Done. */
async function leaveThemeEditor(page: Page): Promise<void> {
  await moreButton(themeEditor(page)).click()
  await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect(unsavedBadge(page)).toHaveCount(0)
  await doneButton(themeEditor(page)).click()
  await expect(themeEditor(page)).toHaveCount(0)
}

/** An edit the theme keeps: its text box one step to the right. */
async function nudgeTheme(page: Page, id: string): Promise<void> {
  await themeEditor(page).locator(`[data-editor-layer="theme:${id}:text"] button[class*="layerMain"]`).click()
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
    // A scripture theme of the church's own, a copy of the one that ships, filed beside it.
    const first = (await themesOf(page)).find((t) => t.id === 'layout-scripture')!
    await invoke(page, 'library:saveTheme', { ...structuredClone(first), id: SECOND, name: `${P} Second`, system: false, createdAt: now, updatedAt: now } as Theme)
    await store(page, 'refreshLibrary', ['themes', 'props'])
  })

  test.afterAll(async () => {
    const page = rig.h?.page
    if (page) {
      for (const t of await themesOf(page).catch(() => [] as Theme[])) {
        if (t.id.startsWith(P) || t.name.startsWith(P)) await invoke(page, 'library:deleteTheme', t.id).catch(() => undefined)
      }
    }
    await rig.stop()
  })

  test('Escape on the palette over the theme editor closes the palette alone, and a scripture theme’s edits stay', async () => {
    const page = rig.page
    await openThemeEditor(page, SECOND)
    await nudgeTheme(page, SECOND)
    await store(page, 'setOverlay', { searchOpen: true })
    await expect.poll(() => storeState<boolean>(page, 'searchOpen')).toBe(true)
    await blur(page)
    await page.keyboard.press('Escape')
    await expect.poll(() => storeState<boolean>(page, 'searchOpen'), 'Escape did not close the palette').toBe(false)
    await expect(themeEditor(page), 'Escape for the palette closed the editor').toBeVisible()
    await expect(unsavedBadge(page), 'the edits went with the palette').toBeVisible()
    await expect.poll(() => storeState<string[]>(page, 'unsavedWork')).toContain('slide-editor')
    await leaveThemeEditor(page)
  })

  test('Duplicate on a scripture theme in the rail opens the copy, with the changes made to it, filed beside it', async () => {
    const page = rig.page
    await openThemeEditor(page, SECOND)
    await nudgeTheme(page, SECOND)

    await themeEditor(page).locator(`[data-editor-entry="${SECOND}"]`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click()
    await expect.poll(async () => (await themesOf(page)).some((t) => t.name === `${P} Second copy`), 'the copy was not saved').toBe(true)
    const themes = await themesOf(page)
    const copy = themes.find((t) => t.name === `${P} Second copy`)!
    const second = themes.find((t) => t.id === SECOND)!
    await expect(currentEntry(page), 'the editor went to another theme than the copy').toHaveAttribute('data-editor-entry', copy.id)
    // A theme of the church's own, in the category of the one it was copied from, with the change made to it.
    expect(copy).toMatchObject({ system: false, categoryId: 'category-scripture' })
    expect(copy.textRect!.x, 'the copy did not take the change').toBeGreaterThan(second.textRect!.x)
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
    await expect(editor.getByRole('combobox', { name: 'Font family' })).toBeVisible()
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

/** The app again, on the profile the last one left. */
async function startAgain(old: Harness): Promise<Harness> {
  // Its renderer and GPU processes take a moment to follow it.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  return launch({ userData: old.userData })
}

test.describe('closing the window over a theme or a stage layout’s edits', () => {
  // A Mac's window closing leaves the app in its Dock, which is another question.
  test.skip(process.platform === 'darwin', 'a Mac app stays in the Dock when its window closes')

  test('the theme editor saves a scripture theme’s edits and goes, and asks only when it cannot', async () => {
    test.setTimeout(120_000)
    let h = await launch()
    const left = async (): Promise<number> => (await themesOf(h.page)).find((t) => t.id === 'layout-scripture')!.textRect!.x
    try {
      const was = await left()
      await openThemeEditor(h.page, 'layout-scripture')
      await refuseSaves(h, true, ['library:saveTheme'])
      await nudgeTheme(h.page, 'layout-scripture')
      await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).toContain('slide-editor')

      await closeWindow(h.page)
      await expect(question(h.page), 'the window closed over edits it could not save').toBeVisible()
      expect(h.app.process().exitCode).toBeNull()
      await question(h.page).getByRole('button', { name: 'Cancel' }).click()
      await expect(question(h.page)).toHaveCount(0)
      await expect(unsavedBadge(h.page)).toBeVisible()
      expect(await left()).toBe(was)

      await refuseSaves(h, false)
      const gone = exitWithin(h, 20_000)
      await closeWindow(h.page)
      expect(await gone, 'the window stayed though the theme could be saved').not.toBe('running')
      h = await startAgain(h)
      expect(await left(), 'the theme’s edits went with the window').toBeGreaterThan(was)
      await h.page.waitForTimeout(1500) // an absence has to be waited for
      await expect(h.page.getByRole('dialog', { name: 'Recovered changes' })).toHaveCount(0)
    } finally {
      await h.close()
    }
  })

  test('the stage layout editor saves its layout and goes, and asks only when it cannot', async () => {
    test.setTimeout(120_000)
    let h = await launch()
    const left = async (): Promise<number> =>
      (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).stageLayouts.find((l) => l.id === STAGE)!.objects[0].rect.x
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
      await refuseSaves(h, true, ['library:saveStageLayout'])
      await editor.locator(`[data-stage-object-row-id="${P}-words"] button[title]`).last().click()
      await blur(h.page)
      await h.page.keyboard.press('ArrowRight')
      await expect(editor.getByText('Unsaved changes', { exact: true })).toBeVisible()
      await expect.poll(() => storeState<string[]>(h.page, 'unsavedWork')).toContain('stage-editor')

      await closeWindow(h.page)
      await expect(question(h.page), 'the window closed over a layout it could not save').toBeVisible()
      expect(h.app.process().exitCode).toBeNull()
      await question(h.page).getByRole('button', { name: 'Cancel' }).click()
      await expect(editor.getByText('Unsaved changes', { exact: true })).toBeVisible()
      expect(await left()).toBe(100)

      await refuseSaves(h, false)
      const gone = exitWithin(h, 20_000)
      await closeWindow(h.page)
      expect(await gone, 'the window stayed though the layout could be saved').not.toBe('running')
      h = await startAgain(h)
      expect(await left(), 'the layout’s edits went with the window').toBeGreaterThan(100)
    } finally {
      await h.close()
    }
  })
})
