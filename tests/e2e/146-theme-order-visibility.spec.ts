/**
 * A theme's pieces under the slide's content, and a layer's Visibility.
 *
 * Reported from the desk: a banner a theme's Title and Text were meant to sit
 * on covered them on the screens, whatever order the theme editor showed,
 * and a theme's accent bar stood alone on a slide with no words. Now a
 * theme's pictures and shapes lie under the slide's words and pictures unless
 * the theme's editor puts one in front, the order is kept, and a layer can
 * be shown only while a text box has words — the Layer tab's Visibility, as
 * ProPresenter's.
 *
 * Driven through the theme editor, and read off an audience screen.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, Output, Slide, Theme } from '../../src/shared/types'

let h: Harness
let screen: Page
let outputId = ''
const P = 'e146'
const THEME = `${P}-theme`

const shape = (id: string, name: string, rect: Layer['rect'], fill: string): Layer =>
  ({ id, kind: 'shape', name, rect, rotation: 0, opacity: 1, visible: true, locked: false, shape: 'rectangle', fill, stroke: null, radius: 0 }) as Layer

const theme = (): Theme => {
  const now = Date.now()
  return {
    id: THEME,
    name: `${P} Banner`,
    system: false,
    active: true,
    background: { type: 'none', value: '' },
    textStyle: defaultTextStyle({ fontSize: 60 }),
    textRect: { x: 340, y: 740, w: 1240, h: 160 },
    layers: [
      shape(`${P}-banner`, `${P} banner`, { x: 300, y: 700, w: 1320, h: 240 }, '#b8c8f0'),
      shape(`${P}-accent`, `${P} accent`, { x: 96, y: 700, w: 12, h: 240 }, '#f5b942')
    ],
    sampleText: 'Announcement words',
    createdAt: now,
    updatedAt: now
  }
}

const words = (id: string, text: string): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: { x: 340, y: 740, w: 1240, h: 160 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text,
    style: defaultTextStyle({ fontSize: 60 }),
    highlights: [],
    linkedKey: null
  }) as Layer

const slideOf = (id: string, text: string): Slide => ({ id, kind: 'text', background: { type: 'none', value: '' }, transition: { kind: 'none', duration: 0 }, layers: [words(`${id}-w`, text)] })
const SLIDES = [slideOf(`${P}-s0`, 'Notices this week'), slideOf(`${P}-s1`, '')]

type Win = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(([name, rest]) => (window as unknown as Win).__STORE__.getState()[name as string]!(...(rest as unknown[])), [fn, args] as const)
const editor = (): Locator => h.page.locator('[data-screen-label="Slide editor"]')
const rows = (): Promise<string[]> =>
  editor().locator('[data-editor-layer]').evaluateAll((els) => els.map((e) => (e.querySelector('[class*="layerName"]')?.textContent ?? '').trim()))
const savedTheme = async (): Promise<Theme> => (await invoke<LibrarySnapshot>(h.page, 'library:snapshot')).themes.find((t) => t.id === THEME)!
/** The audience screen's layers, back to front, by the ids they are drawn under. */
const painted = (): Promise<string[]> =>
  screen.evaluate(() => Array.from(document.querySelectorAll('[data-program-content] [data-slide-layer]')).map((e) => e.getAttribute('data-slide-layer') ?? ''))
const show = async (i: number): Promise<void> => {
  await invoke(h.page, 'program:show', { type: 'slide', itemId: `${P}-item`, slideIndex: i, slide: SLIDES[i] })
  await screen.waitForTimeout(400)
}
const closeEditor = async (): Promise<void> => {
  if ((await editor().count()) === 0) return
  const unsaved = (await editor().getByText('Unsaved changes', { exact: true }).count()) > 0
  await editor().getByRole('button', { name: 'Close', exact: true }).click()
  if (unsaved) await h.page.getByRole('dialog').getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect(editor()).toHaveCount(0)
}

test.beforeAll(async () => {
  h = await launch()
  await h.page.evaluate(async (t) => {
    await ((window as unknown as Win).__STORE__.getState().saveTheme as (t: Theme) => Promise<void>)(t)
  }, theme())
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', { id: `${P}-item`, kind: 'presentation', name: `${P} Notices`, color: '#888888', slides: SLIDES, tags: [], arrangement: null, folderId: null, themeId: null, createdAt: now, updatedAt: now })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Screen 146', null, { windowed: true })
  outputId = out.id
  // The screen wears the theme, as the Announcements look's screens do.
  await invoke(h.page, 'program:updateOutput', outputId, { themeId: THEME })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(outputId)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(outputId))!
})

test.afterAll(async () => {
  await h?.close()
})

test('a theme’s banner lies under the words on the screens, and the editor shows it so', async () => {
  await show(0)
  await expect.poll(painted).toEqual([`${P}-banner`, `${P}-accent`, `${P}-s0-w`])
  await store('openThemeEditor', THEME)
  await expect(editor()).toBeVisible()
  // Back to front: the theme's pieces first, then its Text box.
  expect(await rows()).toEqual([`${P} banner`, `${P} accent`, 'Text'])
  await closeEditor()
})

test('a layer brought in front of the words stays there, saved and reopened', async () => {
  await store('openThemeEditor', THEME)
  await editor().locator('[data-editor-layer]').filter({ hasText: `${P} accent` }).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Bring to front/ }).click()
  expect(await rows()).toEqual([`${P} banner`, 'Text', `${P} accent`])
  await editor().getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await savedTheme()).stack).toEqual([`layer:${P}-banner`, 'text:main', `layer:${P}-accent`])
  await closeEditor()

  await store('openThemeEditor', THEME)
  expect(await rows()).toEqual([`${P} banner`, 'Text', `${P} accent`])
  await expect.poll(painted).toEqual([`${P}-banner`, `${P}-s0-w`, `${P}-accent`])
  // Back under the words, which is how a theme is without a stack.
  await editor().locator('[data-editor-layer]').filter({ hasText: `${P} accent` }).click({ button: 'right' })
  await h.page.getByRole('menuitem', { name: /^Send to back/ }).click()
  await editor().getByRole('button', { name: 'Save', exact: true }).click()
  await expect.poll(async () => (await savedTheme()).stack).toBeUndefined()
  await closeEditor()
})

test('an accent bar shown only while Text has words: there beside words, gone on a blank slide', async () => {
  await store('openThemeEditor', THEME)
  await editor().locator('[data-editor-layer]').filter({ hasText: `${P} accent` }).click()
  await h.page.getByRole('button', { name: 'Layer', exact: true }).click()
  const visibility = editor().locator('[data-layer-visibility]')
  await visibility.getByRole('combobox', { name: 'Shown' }).selectOption('all')
  await expect(visibility.getByRole('combobox', { name: 'Text box' })).toHaveValue('Text')
  await expect(visibility.getByRole('combobox', { name: 'Condition' })).toHaveValue('has-text')
  // The editor still draws it, to be edited.
  await expect(editor().locator(`[class*="frameClip"] [data-slide-layer="${P}-accent"]`)).toHaveCount(1)
  await editor().getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => (await savedTheme()).layers.find((l) => l.id === `${P}-accent`)?.showWhen)
    .toEqual({ match: 'all', conditions: [{ box: 'Text', test: 'has-text' }] })
  await closeEditor()

  await show(0)
  await expect.poll(painted).toContain(`${P}-accent`)
  await show(1)
  await expect.poll(painted).not.toContain(`${P}-accent`)
  // The banner has no conditions: it stays.
  expect(await painted()).toContain(`${P}-banner`)
})
