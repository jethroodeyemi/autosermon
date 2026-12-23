/**
 * The slide editor's shell, every control driven the way an operator drives it.
 *
 * The audit of the editor outside its inspectors found a table of controls that
 * either had no test or had one that only looked (the menu item was offered, the
 * button was visible). Each test here presses the control and reads what it did:
 * what the saved item holds afterwards, which rows the list shows, what the wall
 * is showing. The animations, the Save menu, the slide rail and its menu, the
 * entry rail's menu, the layer list and its menu, the notes, and the pictures and
 * videos that come in from the media window are here; the canvas, the keyboard
 * and the footer are in 114-editor-shell-canvas.spec.ts.
 *
 * Everything this spec writes carries the prefix 113.
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, storeState, type Harness } from './helpers'
import { doneButton, edited, moreButton, saveNow, unsaved } from './saving'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Layer, MediaAsset, Message, MessageTheme, Prop, ServiceItem, Slide, Theme } from '../../src/shared/types'

let h: Harness

const P = '113'
const ITEM = `${P}-item`
const PROP = `${P}-prop`

/* ------------------------------------------------------------ records */

const textLayer = (id: string, name: string, words: string, x = 160, y = 200): Layer => ({
  id,
  kind: 'text',
  name,
  rect: { x, y, w: 800, h: 200 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text: words,
  style: defaultTextStyle({ fontSize: 72 }),
  highlights: [],
  linkedKey: null
})

const boxLayer = (id: string, name: string, x: number, y: number, over: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'shape',
    name,
    rect: { x, y, w: 300, h: 200 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#336699',
    stroke: null,
    radius: 0,
    ...over
  }) as Layer

const slideOf = (id: string, layers: Layer[]): Slide => ({ ...textSlide(''), id, layers })

/** Two slides: the first with three layers to work on, the second with one. */
const seedItem = (): ServiceItem => {
  const now = Date.now()
  return {
    id: ITEM,
    kind: 'presentation',
    name: `${P} Shell`,
    color: '#8b9cf5',
    tags: [],
    slides: [
      slideOf(`${P}-s0`, [
        textLayer(`${P}-words`, `${P} words`, `${P} first`),
        boxLayer(`${P}-a`, `${P} A`, 100, 500),
        boxLayer(`${P}-b`, `${P} B`, 700, 500)
      ]),
      slideOf(`${P}-s1`, [textLayer(`${P}-words2`, `${P} second words`, `${P} second`)])
    ],
    createdAt: now,
    updatedAt: now
  }
}

const seedProp = (): Prop => {
  const now = Date.now()
  return { id: PROP, name: `${P} Prop`, slide: slideOf(`${P}-prop-slide`, [textLayer(`${P}-prop-words`, `${P} prop words`, 'Prop')]), createdAt: now, updatedAt: now }
}

const THEME_A = `${P}-theme-a`
const THEME_B = `${P}-theme-b`
const seedTheme = (id: string, name: string): Theme => {
  const now = Date.now()
  return {
    id,
    name,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle({ fontSize: 90 }),
    layers: [boxLayer(`${id}-box`, `${name} box`, 100, 100)],
    sampleText: `${name} sample`,
    createdAt: now,
    updatedAt: now
  }
}

const MTHEME_A = `${P}-mtheme-a`
const MTHEME_B = `${P}-mtheme-b`
const MESSAGE = `${P}-message`
const seedMessageTheme = (id: string, name: string): MessageTheme => {
  const now = Date.now()
  return { id, name, slide: slideOf(`${id}-slide`, [textLayer(`${id}-words`, `${name} words`, 'Message')]), textLayerId: null, createdAt: now, updatedAt: now }
}
const seedMessage = (): Message => {
  const now = Date.now()
  return { id: MESSAGE, name: `${P} Message`, text: 'Welcome', themeId: MTHEME_A, dismiss: 'manual', values: {}, createdAt: now, updatedAt: now }
}

/* ------------------------------------------------------------ driving */

interface StoreApi {
  openEditor: (itemId?: string, slideIndex?: number) => void
  openOverlayEditor: (kind: 'prop' | 'messageTheme', id: string) => void
  openThemeEditor: (id: string) => void
  closeOverlayEditor: () => void
  closeOverlays: () => void
  refreshLibrary: () => Promise<void>
  setActiveItem: (id: string) => void
  setScreen: (screen: string) => void
  clearLive: () => Promise<void>
}
type Win = { __STORE__: { getState: () => StoreApi } }

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')
const savedItem = async (): Promise<ServiceItem> => {
  const item = (await snapshot()).items.find((i) => i.id === ITEM)
  if (!item) throw new Error('the spec item is not in the library')
  return item
}
const refresh = (): Promise<void> => h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())

/** The item, the prop, two themes and two message themes back as seeded, no editor open, and nothing else of this spec's left. */
async function reset(): Promise<void> {
  await h.page.evaluate(() => {
    const s = (window as unknown as Win).__STORE__.getState()
    s.closeOverlayEditor()
    s.closeOverlays()
  })
  await invoke(h.page, 'program:blackout', false)
  const before = await snapshot()
  const mine = (name: string): boolean => name.startsWith(`${P} `)
  for (const m of before.messages.filter((x) => mine(x.name))) await invoke(h.page, 'messages:delete', m.id)
  for (const t of before.messageThemes.filter((x) => mine(x.name))) await invoke(h.page, 'messages:deleteTheme', t.id)
  for (const t of before.themes.filter((x) => !x.system && mine(x.name))) await invoke(h.page, 'library:deleteTheme', t.id)
  for (const p of (await invoke<Prop[]>(h.page, 'props:list')).filter((x) => mine(x.name))) await invoke(h.page, 'props:delete', p.id)
  await invoke(h.page, 'library:saveItem', seedItem())
  await invoke(h.page, 'props:save', seedProp())
  await invoke(h.page, 'library:saveTheme', seedTheme(THEME_A, `${P} Theme A`))
  await invoke(h.page, 'library:saveTheme', seedTheme(THEME_B, `${P} Theme B`))
  await invoke(h.page, 'messages:saveTheme', seedMessageTheme(MTHEME_A, `${P} Message A`))
  await invoke(h.page, 'messages:saveTheme', seedMessageTheme(MTHEME_B, `${P} Message B`))
  await invoke(h.page, 'messages:save', seedMessage())
  await h.page.evaluate(async (id) => {
    const s = (window as unknown as Win).__STORE__.getState()
    await s.refreshLibrary()
    s.setActiveItem(id)
    s.setScreen('service')
    await s.clearLive()
    // The canvas size, zoom and notes height the last test chose are remembered by the editor.
    window.localStorage.removeItem('autosermon.editor.prefs')
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, ITEM)
  await expect.poll(async () => (await storeState<Prop[]>(h.page, 'props')).some((p) => p.id === PROP)).toBe(true)
  await expect.poll(async () => (await storeState<Theme[]>(h.page, 'themes')).some((t) => t.id === THEME_B)).toBe(true)
  await expect.poll(async () => (await storeState<MessageTheme[]>(h.page, 'messageThemes')).some((t) => t.id === MTHEME_B)).toBe(true)
}

const editor = (): Locator => h.page.locator('[data-screen-label="Slide editor"]')
const propEditor = (): Locator => h.page.locator('[data-screen-label="Props editor"]')
const messageEditor = (): Locator => h.page.locator('[data-screen-label="Message theme editor"]')

async function openItemEditor(slideIndex = 0): Promise<Locator> {
  await h.page.evaluate(([id, i]) => (window as unknown as Win).__STORE__.getState().openEditor(id as string, i as number), [ITEM, slideIndex] as const)
  await expect(editor()).toBeVisible()
  return editor()
}

async function openPropEditor(): Promise<Locator> {
  await h.page.evaluate((id) => (window as unknown as Win).__STORE__.getState().openOverlayEditor('prop', id), PROP)
  await expect(propEditor()).toBeVisible()
  return propEditor()
}

async function openMessageEditor(id = MTHEME_A): Promise<Locator> {
  await h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().openOverlayEditor('messageTheme', i), id)
  await expect(messageEditor()).toBeVisible()
  return messageEditor()
}

async function openThemeEditor(id = THEME_A): Promise<Locator> {
  await h.page.evaluate((i) => (window as unknown as Win).__STORE__.getState().openThemeEditor(i), id)
  await expect(editor()).toBeVisible()
  await expect(editor().locator(`[data-editor-entry="${id}"]`)).toBeVisible()
  return editor()
}

const tool = (scope: Locator, title: string): Locator => scope.locator(`[class*="toolGroup"] button[aria-label="${title}"]`)
const layerRows = (scope: Locator): Locator => scope.locator('[data-editor-layer]')
const layerIds = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
/** The newest toast with this text: the one a test just caused, not one left by the test before. */
const toast = (text: string | RegExp): Locator => h.page.locator('.pretty').filter({ hasText: text }).last()
const menuItem = (label: string | RegExp): Locator => h.page.getByRole('menuitem', { name: label }).first()
/** A menu entry that may carry a check, which makes it a checkbox item. */
const anyMenuItem = (label: string): Locator =>
  h.page.locator('[role="menuitem"], [role="menuitemcheckbox"]').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) }).first()

async function contextMenu(target: Locator): Promise<void> {
  await target.click({ button: 'right' })
  await expect(h.page.locator('[role="menu"]').first()).toBeVisible()
}

/** A submenu opens on a hover of the wrapper around its entry, not of the entry. */
async function openSub(label: string): Promise<void> {
  await menuItem(label).locator('xpath=..').hover()
}

interface ProgramState {
  blackout: boolean
  content: { type: string; itemId?: string; slideIndex?: number } | null
}
/** The slide on the wall as `item:index`, or '' when no slide is up. */
const wall = async (): Promise<string> => {
  const c = (await storeState<ProgramState>(h.page, 'program')).content
  return c?.type === 'slide' ? `${c.itemId}:${c.slideIndex}` : ''
}

const saveMenu = async (scope: Locator, label: string | RegExp): Promise<void> => {
  await moreButton(scope).click()
  await menuItem(label).click()
}
const slideRows = (scope: Locator): Locator => scope.locator('[data-editor-slide]')
const slideIds = (scope: Locator): Promise<string[]> =>
  slideRows(scope).evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-slide') ?? ''))
const row = (scope: Locator, id: string): Locator => scope.locator(`[data-editor-layer="${id}"]`)
const hiddenIds = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer]:has(button[aria-pressed="true"])').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
const pickedRows = (scope: Locator): Promise<string[]> =>
  scope.locator('[data-editor-layer][data-selected]').evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
const layerNames = (scope: Locator): Promise<string[]> => scope.locator('[data-editor-layer] [class*="layerName"]').allTextContents()

/** Where a point of the 1920 by 1080 slide is on the screen (the default canvas size draws it at the frame's size). */
async function onScreen(x: number, y: number): Promise<{ x: number; y: number }> {
  const box = await h.page.locator('[class*="frameClip"]').first().boundingBox()
  if (!box) throw new Error('the canvas is not on screen')
  const k = box.width / 1920
  return { x: box.x + x * k, y: box.y + y * k }
}

/* -------------------------------------------------------------- setup */

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

test.beforeEach(reset)

/* -------------------------------------------------------------- tests */

/* ------------------------------------------------------- Animations */

const animations = (scope: Locator): Locator => scope.getByRole('button', { name: 'Animations', exact: true })
/** The popover: the one box that holds the "Slide transition" title. */
/** The Animations panel, opened if it is not: Ctrl+S, unlike a click elsewhere, does not shut it. */
const openAnimations = async (scope: Locator): Promise<void> => {
  if (!(await scope.getByText('Layer animations', { exact: true }).isVisible())) await animations(scope).click()
  await expect(scope.getByText('Layer animations', { exact: true })).toBeVisible()
}
const transitionPop = (scope: Locator): Locator => scope.getByText('Slide transition', { exact: true }).locator('xpath=..')
/** A layer's row in the popover's list of layers. */
const motionRow = (scope: Locator, name: string): Locator => scope.locator('[data-motion-panel] [role="option"]').filter({ hasText: name })
/** A layer's entrance effect: its row picked, then the effect shown for it. */
const entranceFor = async (scope: Locator, name: string): Promise<Locator> => {
  await motionRow(scope, name).click()
  return scope.locator(`select[title="Entrance for ${name}"]`)
}

test.describe('Animations', () => {
  test('the button opens the transition and entrance lists, and a second click shuts them', async () => {
    const scope = await openItemEditor()
    await expect(scope.getByText('Slide transition', { exact: true })).toBeHidden()

    await animations(scope).click()
    await expect(scope.getByText('Slide transition', { exact: true })).toBeVisible()
    await expect(scope.getByText('Layer animations', { exact: true })).toBeVisible()
    // Every layer of the slide has its own entrance to set.
    for (const name of [`${P} words`, `${P} A`, `${P} B`]) await expect(await entranceFor(scope, name)).toBeVisible()

    await animations(scope).click()
    await expect(scope.getByText('Slide transition', { exact: true })).toBeHidden()
    expect(await edited(scope).count(), 'opening a popover made unsaved work').toBe(0)
  })

  test('a transition kind chosen there is saved with the slide, and only that slide', async () => {
    const scope = await openItemEditor()
    const kinds = [
      ['Zoom', 'zoom'],
      ['None', 'none'],
      ['Slide', 'slide'],
      ['Fade', 'fade']
    ] as const
    // The deck starts on Fade, so the first pick is a change and so is each after it.
    for (const [label, kind] of kinds) {
      await openAnimations(scope)
      await transitionPop(scope).getByRole('button', { name: label, exact: true }).click()
      await expect(edited(scope), `${label} was not taken as an edit`).toBeVisible()
      await saveNow(h.page)
      await expect.poll(async () => (await savedItem()).slides[0].transition.kind, `${label} was not saved`).toBe(kind)
      await expect(unsaved(scope)).toHaveCount(0)
    }
    // The second slide never had its transition touched.
    expect((await savedItem()).slides[1].transition.kind).toBe('fade')
  })

  test('the duration slider sets the milliseconds, shown beside it, and saves them', async () => {
    const scope = await openItemEditor()
    await animations(scope).click()
    const slider = scope.getByLabel('Transition duration')
    await expect(slider).toHaveValue('220')
    await expect(transitionPop(scope).getByText('220ms', { exact: true })).toBeVisible()

    await slider.fill('600')
    await expect(slider).toHaveValue('600')
    await expect(transitionPop(scope).getByText('600ms', { exact: true }), 'the label did not follow the slider').toBeVisible()
    await expect(edited(scope)).toBeVisible()
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].transition.duration).toBe(600)
    expect((await savedItem()).slides[1].transition.duration, 'the other slide changed too').toBe(220)

    // The slider's end stops are real: 0 is an instant cut.
    await openAnimations(scope)
    await slider.fill('0')
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].transition.duration).toBe(0)
  })

  test('a layer’s entrance is an edit of the slide: one undo step, saved with that layer alone, and None takes it off', async () => {
    const scope = await openItemEditor()
    await animations(scope).click()
    const entrance = await entranceFor(scope, `${P} A`)
    await expect(entrance).toHaveValue('none')
    await entrance.selectOption('fade')
    await expect(entrance).toHaveValue('fade')
    await expect(edited(scope)).toBeVisible()
    await expect(scope.getByRole('button', { name: 'Undo' })).toBeEnabled()

    // Saved on that layer, and on no other.
    await saveNow(h.page)
    await expect(toast('Saved 2 slides')).toBeVisible()
    const layers = (await savedItem()).slides[0].layers
    expect(layers.map((l) => l.id)).toEqual([`${P}-words`, `${P}-a`, `${P}-b`])
    expect(layers.map((l) => l.motion?.in?.[0]?.effect ?? l.entrance ?? 'none')).toEqual(['none', 'fade', 'none'])

    // None takes the field off again, rather than saving "none".
    await openAnimations(scope)
    await (await entranceFor(scope, `${P} A`)).selectOption('none')
    await saveNow(h.page)
    await expect.poll(async () => JSON.stringify((await savedItem()).slides[0].layers)).not.toMatch(/entrance|"motion"/)
  })

  test('Play entrance fades the chosen layer in on the canvas and puts the slide back', async () => {
    const scope = await openItemEditor()
    const a = await onScreen(250, 600) // layer A
    const words = await onScreen(400, 300) // the words, whose entrance stays None

    await animations(scope).click()
    await (await entranceFor(scope, `${P} A`)).selectOption('fade')
    // Saved first, so what the preview leaves behind can be told from the edit itself.
    await saveNow(h.page)
    await expect(unsaved(scope)).toHaveCount(0)
    await openAnimations(scope)

    /*
     * The preview lasts well under a second, so it is watched from inside the
     * page: every frame, the opacity the canvas gives what is at each point
     * (the layer's own wrapper carries it). The slide is rebuilt when the
     * preview starts, so the elements are looked up afresh each frame.
     */
    const seen = await h.page.evaluate(
      ([ax, ay, wx, wy]) =>
        new Promise<{ a: number[]; w: number[] }>((resolve) => {
          const clip = document.querySelector('[class*="frameClip"]')!
          // The entrance is a CSS animation, so what is painted is the computed opacity.
          const opacityAt = (x: number, y: number): number =>
            document
              .elementsFromPoint(x, y)
              .filter((el): el is HTMLElement => el instanceof HTMLElement && clip.contains(el))
              .reduce((product, el) => product * Number(getComputedStyle(el).opacity), 1)
          const out = { a: [] as number[], w: [] as number[] }
          const play = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('Play entrance'))
          if (!play) throw new Error('there is no Play entrance button')
          out.a.push(opacityAt(ax, ay))
          out.w.push(opacityAt(wx, wy))
          play.click()
          const t0 = performance.now()
          const tick = (): void => {
            out.a.push(opacityAt(ax, ay))
            out.w.push(opacityAt(wx, wy))
            if (performance.now() - t0 < 1500) requestAnimationFrame(tick)
            else resolve(out)
          }
          requestAnimationFrame(tick)
        }),
      [a.x, a.y, words.x, words.y] as const
    )

    expect(seen.a[0], 'the layer was not showing before the preview').toBe(1)
    expect(Math.min(...seen.a), 'the layer never faded in: the preview did nothing').toBeLessThan(0.5)
    expect(seen.a[seen.a.length - 1], 'the layer was left faded when the preview ended').toBe(1)
    expect(Math.min(...seen.w), 'a layer set to None was animated').toBe(1)
    expect(await unsaved(scope).count(), 'playing a preview made unsaved work').toBe(0)
  })

  test('the menu’s own preview plays an entrance as it is chosen, Play plays it there and on the canvas, and the menu scrolls with the preview kept in view', async () => {
    const scope = await openItemEditor()
    await animations(scope).click()
    const pop = h.page.locator('[data-popover]').filter({ has: h.page.locator('[data-motion-panel]') })
    const preview = pop.locator('[data-motion-preview]')
    await expect(preview).toBeVisible()
    await expect(preview).toHaveAttribute('data-motion-preview', 'rest')
    const box = (await preview.boundingBox())!
    expect(box.width / box.height, 'the preview is not drawn at the slide’s shape').toBeCloseTo(16 / 9, 1)
    await expect(preview.locator(`[data-slide-layer="${P}-a"]`), 'the preview does not draw the slide’s layers').toHaveCount(1)

    /** Samples layer A's painted opacity, in the preview and on the canvas, every frame until read. */
    const watch = (): Promise<void> =>
      h.page.evaluate((id) => {
        const opacity = (root: string): number => {
          const wrap = document.querySelector<HTMLElement>(`${root} [data-slide-layer="${id}"]`)
          if (!wrap) return -1
          const inner = wrap.querySelector<HTMLElement>('[data-layer-entrance]')
          return parseFloat(getComputedStyle(wrap).opacity) * (inner ? parseFloat(getComputedStyle(inner).opacity) : 1)
        }
        const seen = { preview: [] as number[], canvas: [] as number[], states: [] as string[] }
        const tick = (): void => {
          seen.preview.push(opacity('[data-motion-preview]'))
          seen.canvas.push(opacity('[class*="frameClip"]'))
          seen.states.push(document.querySelector('[data-motion-preview]')?.getAttribute('data-motion-preview') ?? '')
          ;(window as unknown as { __motion: number }).__motion = requestAnimationFrame(tick)
        }
        ;(window as unknown as { __seen: typeof seen }).__seen = seen
        tick()
      }, `${P}-a`)
    const read = (): Promise<{ preview: number[]; canvas: number[]; states: string[] }> =>
      h.page.evaluate(() => {
        const w = window as unknown as { __motion: number; __seen: { preview: number[]; canvas: number[]; states: string[] } }
        cancelAnimationFrame(w.__motion)
        return w.__seen
      })

    // A change made in the menu plays in the preview, and leaves the canvas being edited still.
    const entrance = await entranceFor(scope, `${P} A`)
    await watch()
    await entrance.selectOption('fade')
    await expect(preview, 'the preview did not play the change').toHaveAttribute('data-motion-preview', 'in')
    await expect(preview, 'the preview did not come back to rest').toHaveAttribute('data-motion-preview', 'rest', { timeout: 5_000 })
    let seen = await read()
    expect(Math.min(...seen.preview.filter((o) => o >= 0)), 'the layer never faded in the preview').toBeLessThan(0.5)
    expect(seen.preview[seen.preview.length - 1], 'the preview left the layer faded').toBe(1)
    expect(Math.min(...seen.canvas), 'the canvas played a change made in the menu').toBe(1)

    // Play entrance plays it in both.
    await watch()
    await pop.getByRole('button', { name: 'Play entrance' }).click()
    await expect(preview).toHaveAttribute('data-motion-preview', 'rest', { timeout: 5_000 })
    await h.page.waitForTimeout(400)
    seen = await read()
    expect(seen.states, 'Play entrance did not play the preview').toContain('in')
    expect(Math.min(...seen.preview.filter((o) => o >= 0)), 'Play entrance did not fade the layer in the preview').toBeLessThan(0.5)
    expect(Math.min(...seen.canvas), 'Play entrance did not fade the layer on the canvas').toBeLessThan(0.5)

    // Grown past the window with more effects, it stops at the window's edge and scrolls, the preview kept at its top.
    for (let i = 0; i < 4; i++) await pop.getByRole('button', { name: '+ Add entrance effect' }).click()
    await expect(pop.locator('[data-motion-steps="in"] [data-motion-step="in"]')).toHaveCount(5)
    const room = await h.page.evaluate(() => window.innerHeight)
    const popBox = (await pop.boundingBox())!
    expect(popBox.y + popBox.height, 'the menu runs past the window’s bottom').toBeLessThanOrEqual(room)
    expect(await pop.evaluate((el) => el.scrollHeight > el.clientHeight + 4), 'the menu does not scroll').toBe(true)
    await pop.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const last = pop.getByRole('checkbox', { name: 'Build again on each slide' })
    const lastBox = (await last.boundingBox())!
    expect(lastBox.y + lastBox.height, 'the last control is out of reach').toBeLessThanOrEqual(popBox.y + popBox.height)
    const kept = (await preview.boundingBox())!
    expect(kept.y, 'the preview scrolled away with the menu').toBeGreaterThanOrEqual(popBox.y - 1)
    expect(kept.y + kept.height).toBeLessThan(popBox.y + popBox.height)
    await last.check()
    await expect(last).toBeChecked()
  })
})

/* ------------------------------------------------- Done and the ⋯ menu */

test.describe('Done and the ⋯ menu', () => {
  test('one button leaves the editor, and nothing in the header asks to be saved', async () => {
    for (const open of [openItemEditor, openPropEditor, openMessageEditor]) {
      const scope = await open()
      await expect(doneButton(scope)).toBeVisible()
      for (const name of ['Save', 'Close', '← Back', 'Save options'])
        expect(await scope.getByRole('button', { name, exact: true }).count(), `${name} is still in the header`).toBe(0)
      await doneButton(scope).click()
      await expect(scope).toHaveCount(0)
    }
  })

  test('lists Save as theme and Discard changes, which waits for a change', async () => {
    const scope = await openItemEditor()
    await moreButton(scope).click()
    await expect(menuItem(/^Save as theme/)).toBeEnabled()
    // A slide is saved as it is edited, so there is nothing to press Save for.
    await expect(menuItem(/^Save(?! as)/)).toHaveCount(0)
    await expect(menuItem('Discard changes'), 'there is nothing to discard in a clean editor').toBeDisabled()
    await h.page.keyboard.press('Escape')
    await expect(h.page.locator('[role="menu"]')).toHaveCount(0)
    await expect(editor(), 'Escape for the menu closed the editor').toBeVisible()

    await tool(scope, 'Text box').click()
    await moreButton(scope).click()
    await expect(menuItem('Discard changes')).toBeEnabled()
    await h.page.keyboard.press('Escape')
  })

  test('a prop is saved from the menu once it has changed, and has no Save as theme', async () => {
    const scope = await openPropEditor()
    await moreButton(scope).click()
    await expect(menuItem('Discard changes')).toBeVisible()
    expect(await h.page.getByRole('menuitem', { name: /Save as theme/ }).count()).toBe(0)
    await expect(menuItem(/^Save/), 'there is nothing to save in a clean editor').toBeDisabled()
    await h.page.keyboard.press('Escape')

    const layers = async (): Promise<number> =>
      (await invoke<Prop[]>(h.page, 'props:list')).find((p) => p.id === PROP)!.slide.layers.length
    const before = await layers()
    await tool(scope, 'Text box').click()
    await expect(scope.getByText('Unsaved changes', { exact: true })).toBeVisible()
    await saveMenu(scope, /^Save/)
    await expect.poll(layers, 'Save in the menu wrote nothing').toBe(before + 1)
    await expect(unsaved(scope)).toHaveCount(0)
    await expect(propEditor(), 'Save closed the editor').toBeVisible()
  })

  test('Done writes the edit and closes the editor, without a question', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Text box').click()
    await doneButton(scope).click()

    await expect(editor()).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)
    expect((await savedItem()).slides[0].layers, 'the edit was not written before the editor closed').toHaveLength(4)
  })

  test('Save as theme makes a theme of the slide: its background, its words, and the layers around them', async () => {
    const item = seedItem()
    item.slides[0].background = { type: 'solid', value: '#123456' }
    item.slides[0].layers = item.slides[0].layers.map((l) =>
      l.id === `${P}-words` && l.kind === 'text' ? ({ ...l, style: defaultTextStyle({ fontSize: 66 }) } as Layer) : l
    )
    await invoke(h.page, 'library:saveItem', item)
    await refresh()

    const scope = await openItemEditor()
    await saveMenu(scope, /^Save as theme/)
    const dialog = h.page.getByRole('dialog', { name: 'Save as theme' })
    await expect(dialog).toBeVisible()
    const name = dialog.getByLabel('Theme name')
    await expect(name, 'the name offered is not the item’s').toHaveValue(`${P} Shell theme`)
    await name.fill(`${P} Made`)
    await dialog.getByRole('button', { name: 'Create theme' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(toast(`Created theme “${P} Made”`)).toBeVisible()

    const made = (await snapshot()).themes.find((t) => t.name === `${P} Made`)
    expect(made, 'no theme was made').toBeTruthy()
    expect(made!.system).toBe(false)
    expect(made!.background).toMatchObject({ type: 'solid', value: '#123456' })
    expect(made!.textStyle.fontSize, 'the words’ style is not the theme’s').toBe(66)
    expect(made!.sampleText).toBe(`${P} first`)
    expect(made!.layers.map((l) => l.name), 'the words are in the layers, or the others are missing').toEqual([`${P} A`, `${P} B`])
    // The editor is as it was: a theme made from a slide does not change the slide.
    await expect(editor()).toBeVisible()
    expect(await edited(scope).count()).toBe(0)
  })

  test('Discard changes, once confirmed, puts the editor and the library back as it was opened, and Undo brings the edits back', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Text box').click()
    await tool(scope, 'Timer').click()
    await expect(layerRows(scope)).toHaveCount(5)
    await expect(edited(scope)).toBeVisible()

    await saveMenu(scope, 'Discard changes')
    const dialog = h.page.getByRole('dialog', { name: 'Discard changes?' })
    // Cancel keeps the work.
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(layerRows(scope)).toHaveCount(5)
    // They are in the library by now, saved as they were made: Discard changes still goes back past that.
    await expect.poll(async () => (await savedItem()).slides[0].layers.length).toBe(5)

    await saveMenu(scope, 'Discard changes')
    await h.page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Discard changes' }).click()
    await expect(layerRows(scope), 'the layers added were not taken back').toHaveCount(3)
    await expect(toast('Changes discarded')).toBeVisible()
    expect(await pickedRows(scope), 'the new layer was still picked').toEqual([])
    await expect.poll(async () => (await savedItem()).slides[0].layers.length, 'the library kept what was discarded').toBe(3)
    await expect(unsaved(scope)).toHaveCount(0)
    // Nothing is left to discard, and the discard is a step like any other.
    await moreButton(scope).click()
    await expect(menuItem('Discard changes')).toBeDisabled()
    await h.page.keyboard.press('Escape')
    await scope.getByRole('button', { name: 'Undo' }).click()
    await expect(layerRows(scope), 'Undo did not bring the edits back').toHaveCount(5)
    await expect.poll(async () => (await savedItem()).slides[0].layers.length).toBe(5)
  })

  test('an item deleted while its editor is open leaves "Nothing to edit" and a way back', async () => {
    const scope = await openItemEditor()
    await invoke(h.page, 'library:deleteItem', ITEM)
    await refresh()

    await expect(scope.getByText('Nothing to edit', { exact: true })).toBeVisible()
    await expect(moreButton(scope), 'the menu is offered with nothing to edit').toBeDisabled()
    await scope.getByRole('button', { name: 'Back to service' }).click()
    await expect(editor()).toHaveCount(0)
    expect(await storeState<boolean>(h.page, 'editorOpen')).toBe(false)
  })

  test('in the Props editor the same pane says Back, and Back closes it', async () => {
    const scope = await openPropEditor()
    await invoke(h.page, 'props:delete', PROP)
    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().refreshLibrary())
    await expect(scope.getByText('Nothing to edit', { exact: true })).toBeVisible()
    await scope.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(propEditor()).toHaveCount(0)
  })
})

/* ---------------------------------------------------------- Slide rail */

/** An entry of an open submenu: a submenu is a menu named for the entry that opened it, and ticks its current choice. */
const subItem = (menu: string, label: string): Locator =>
  h.page
    .getByRole('menu', { name: menu })
    .locator('[role="menuitem"], [role="menuitemcheckbox"]')
    .filter({ hasText: new RegExp(`^\\s*${label}\\s*✓?\\s*$`) })
const slideRail = (scope: Locator): Locator => scope.locator('[class*="slidesScroll"]')
const rightClickEmptyCanvas = async (): Promise<void> => {
  // Below the three seeded layers, so nothing is under the pointer.
  const at = await onScreen(1700, 1000)
  await h.page.mouse.click(at.x, at.y, { button: 'right' })
  await expect(h.page.locator('[role="menu"]').first()).toBeVisible()
}

test.describe('The slide rail and its menu', () => {
  test('a row opens that slide: its layers show, the row is marked, and no layer stays picked', async () => {
    const scope = await openItemEditor()
    await row(scope, `${P}-a`).locator('button[class*="layerMain"]').click()
    expect(await pickedRows(scope)).toEqual([`${P}-a`])

    await slideRows(scope).nth(1).click()
    expect(await layerIds(scope), 'the layer list did not switch to the second slide').toEqual([`${P}-words2`])
    await expect(slideRows(scope).nth(1)).toHaveAttribute('data-selected', 'true')
    await expect(slideRows(scope).nth(0)).not.toHaveAttribute('data-selected', /.*/)
    expect(await pickedRows(scope), 'the first slide’s pick followed the click').toEqual([])
    expect(await storeState<number>(h.page, 'selectedSlideIndex'), 'the service did not follow the editor').toBe(1)

    await slideRows(scope).nth(0).click()
    expect(await layerIds(scope)).toEqual([`${P}-words`, `${P}-a`, `${P}-b`])
    await expect(slideRows(scope).nth(0)).toHaveAttribute('data-selected', 'true')
    expect(await storeState<number>(h.page, 'selectedSlideIndex')).toBe(0)
  })

  test('Go live sends the slide as the editor holds it, and its row shows it is up', async () => {
    const scope = await openItemEditor(1)
    // The green outline is for what the audience can see, so the output has to be on.
    const wasLive = (await storeState<{ live: boolean }>(h.page, 'program')).live
    await invoke(h.page, 'program:setLive', true)
    try {
      await tool(scope, 'Text box').click()
      await expect(layerRows(scope)).toHaveCount(2)
      await contextMenu(slideRows(scope).nth(1))
      await menuItem('Go live').click()

      await expect.poll(wall, 'the slide did not go up').toBe(`${ITEM}:1`)
      await expect(slideRows(scope).nth(1)).toHaveAttribute('data-live', 'true')
      await expect(slideRows(scope).nth(0)).not.toHaveAttribute('data-live', /.*/)
      const live = (await storeState<ProgramState & { content: { slide: { layers: unknown[] } } }>(h.page, 'program')).content
      expect(live.slide.layers, 'the wall got the saved slide, not the one being edited').toHaveLength(2)
    } finally {
      await invoke(h.page, 'program:setLive', wasLive)
    }
  })

  test('Copy slide then the canvas menu’s Paste slide adds a copy after the current slide, with layers of its own', async () => {
    const scope = await openItemEditor()
    await rightClickEmptyCanvas()
    await expect(menuItem('Paste slide'), 'Paste is offered with nothing copied').toBeDisabled()
    await h.page.keyboard.press('Escape')

    await contextMenu(slideRows(scope).nth(0))
    await menuItem('Copy slide').click()
    await expect(slideRows(scope)).toHaveCount(2)
    expect(await edited(scope).count(), 'copying changed the slide').toBe(0)

    await rightClickEmptyCanvas()
    await menuItem('Paste slide').click()
    await expect(slideRows(scope)).toHaveCount(3)
    await expect(slideRows(scope).nth(1)).toHaveAttribute('data-selected', 'true')
    await expect(edited(scope)).toBeVisible()
    const pasted = await layerIds(scope)
    expect(pasted).toHaveLength(3)
    for (const id of [`${P}-words`, `${P}-a`, `${P}-b`]) expect(pasted, 'the copy shares a layer id with the original').not.toContain(id)

    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides.length).toBe(3)
    const saved = await savedItem()
    expect(saved.slides.map((s) => s.id).slice(0, 1).concat(saved.slides.slice(2).map((s) => s.id))).toEqual([`${P}-s0`, `${P}-s1`])
    const words = saved.slides[1].layers.find((l) => l.kind === 'text')
    expect(words && words.kind === 'text' ? words.text : '').toBe(`${P} first`)
  })

  test('Group files a slide under a section, shows its dot and name, and Ungroup takes it back', async () => {
    const scope = await openItemEditor()
    await contextMenu(slideRows(scope).nth(0))
    await openSub('Group')
    await expect(subItem('Group', 'Ungroup')).toBeVisible()
    await subItem('Group', 'Chorus').click()

    await expect(slideRows(scope).nth(0)).toHaveAttribute('title', 'Chorus')
    await expect(slideRows(scope).nth(0).locator('[class*="groupDot"]')).toHaveCount(1)
    await expect(slideRows(scope).nth(1).locator('[class*="groupDot"]'), 'the other slide was grouped too').toHaveCount(0)
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].group).toBe('Chorus')
    expect((await savedItem()).slides[1].group).toBeUndefined()

    // The menu knows where the slide is filed.
    await contextMenu(slideRows(scope).nth(0))
    await openSub('Group')
    await expect(subItem('Group', 'Chorus')).toContainText('✓')
    await expect(subItem('Group', 'Verse 1')).not.toContainText('✓')
    await subItem('Group', 'Ungroup').click()
    await expect(slideRows(scope).nth(0)).toHaveAttribute('title', 'Slide 1')
    await expect(slideRows(scope).nth(0).locator('[class*="groupDot"]')).toHaveCount(0)
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].group).toBeUndefined()
  })

  test('Transition sets the kind for that slide alone and ticks the current one', async () => {
    const scope = await openItemEditor()
    const kinds: Array<[string, string]> = [
      ['Zoom', 'zoom'],
      ['None', 'none'],
      ['Slide', 'slide'],
      ['Fade', 'fade']
    ]
    for (const [label, kind] of kinds) {
      await contextMenu(slideRows(scope).nth(1))
      await openSub('Transition')
      await subItem('Transition', label).click()
      await saveNow(h.page)
      await expect.poll(async () => (await savedItem()).slides[1].transition.kind, `${label} was not saved`).toBe(kind)
      const saved = await savedItem()
      expect(saved.slides[1].transition.duration, 'the length was lost').toBe(220)
      if (kind !== 'fade') expect(saved.slides[0].transition.kind, 'the first slide changed too').toBe('fade')
    }
    await contextMenu(slideRows(scope).nth(1))
    await openSub('Transition')
    await expect(subItem('Transition', 'Fade')).toContainText('✓')
    await expect(subItem('Transition', 'Zoom')).not.toContainText('✓')
    await h.page.keyboard.press('Escape')
  })

  test('Move up and Move down reorder the deck, keep the moved slide selected, and stop at the ends', async () => {
    const scope = await openItemEditor()
    await contextMenu(slideRows(scope).nth(0))
    await expect(menuItem('Move up')).toBeDisabled()
    await menuItem('Move down').click()
    expect(await slideIds(scope)).toEqual([`${P}-s1`, `${P}-s0`])
    await expect(slideRows(scope).nth(1)).toHaveAttribute('data-selected', 'true')
    expect(await layerIds(scope), 'the editor stayed on the wrong slide').toEqual([`${P}-words`, `${P}-a`, `${P}-b`])

    await contextMenu(slideRows(scope).nth(1))
    await expect(menuItem('Move down')).toBeDisabled()
    await menuItem('Move up').click()
    expect(await slideIds(scope)).toEqual([`${P}-s0`, `${P}-s1`])

    await contextMenu(slideRows(scope).nth(0))
    await menuItem('Move down').click()
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides.map((s) => s.id)).toEqual([`${P}-s1`, `${P}-s0`])
  })

  test('Delete slide removes it with no question, Undo brings it back, and the last one leaves an empty deck', async () => {
    const scope = await openItemEditor()
    await contextMenu(slideRows(scope).nth(1))
    await menuItem('Delete slide').click()
    expect(await slideIds(scope)).toEqual([`${P}-s0`])
    expect(await h.page.getByRole('dialog').count(), 'a question was asked').toBe(0)
    await expect(scope.getByText('Slides (1)', { exact: true })).toBeVisible()
    await expect(edited(scope)).toBeVisible()

    await h.page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => slideIds(scope)).toEqual([`${P}-s0`, `${P}-s1`])

    await contextMenu(slideRows(scope).nth(0))
    await menuItem('Delete slide').click()
    await contextMenu(slideRows(scope).nth(0))
    await menuItem('Delete slide').click()
    await expect(slideRail(scope).getByText('No slides', { exact: true })).toBeVisible()
    await expect(scope.getByText('Slides (0)', { exact: true })).toBeVisible()
    await expect(scope.getByText('No slides yet', { exact: true })).toBeVisible()
    await expect(scope.getByRole('button', { name: 'Export slide images' }), 'nothing to export').toBeDisabled()
  })

  test('Save keeps the undo history: an edit saved can still be undone, and the undo is saved as well', async () => {
    const scope = await openItemEditor()
    await contextMenu(slideRows(scope).nth(1))
    await menuItem('Delete slide').click()
    await expect.poll(() => slideIds(scope)).toEqual([`${P}-s0`])
    await saveNow(h.page)
    await expect(unsaved(scope)).toHaveCount(0)
    await expect.poll(async () => (await savedItem()).slides.map((s) => s.id)).toEqual([`${P}-s0`])
    // The library's answer to the save has come back; give it a moment to reach the editor.
    await h.page.waitForTimeout(500)

    const undo = scope.getByRole('button', { name: 'Undo' })
    await expect(undo, 'Save wiped the undo history').toBeEnabled()
    await undo.click()
    await expect.poll(() => slideIds(scope)).toEqual([`${P}-s0`, `${P}-s1`])
    await expect.poll(async () => (await savedItem()).slides.map((s) => s.id), 'the undo was not saved').toEqual([`${P}-s0`, `${P}-s1`])
  })

  test('an item with no slides offers Add slide in the rail and on the canvas, and each makes the first one', async () => {
    await invoke(h.page, 'library:saveItem', { ...seedItem(), slides: [] })
    await refresh()
    const scope = await openItemEditor()
    await expect(scope.getByText('Slides (0)', { exact: true })).toBeVisible()
    await expect(slideRail(scope).getByText('No slides', { exact: true })).toBeVisible()
    await expect(scope.getByText('No slides yet', { exact: true })).toBeVisible()

    await slideRail(scope).getByRole('button', { name: 'Add slide', exact: true }).click()
    await expect(slideRows(scope)).toHaveCount(1)
    await expect(scope.getByText('Slides (1)', { exact: true })).toBeVisible()
    await expect(scope.getByText('No slides yet')).toHaveCount(0)
    await expect(slideRows(scope).first()).toHaveAttribute('data-selected', 'true')
    expect(await layerIds(scope), 'the new slide came with nothing on it').toHaveLength(1)

    // Empty it again and use the button on the canvas.
    await contextMenu(slideRows(scope).nth(0))
    await menuItem('Delete slide').click()
    await expect(scope.getByText('No slides yet', { exact: true })).toBeVisible()
    await scope.locator('[class*="emptyStage"]').getByRole('button', { name: 'Add slide', exact: true }).click()
    await expect(slideRows(scope)).toHaveCount(1)
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides.length).toBe(1)
  })
})

/* ---------------------------------------------------------- Entry rail */

const entry = (scope: Locator, id: string): Locator => scope.locator(`[data-editor-entry="${id}"]`)
const messageThemes = (): Promise<MessageTheme[]> => storeState<MessageTheme[]>(h.page, 'messageThemes')
const themesNow = (): Promise<Theme[]> => storeState<Theme[]>(h.page, 'themes')
const messageThemeNamed = async (name: string): Promise<MessageTheme | undefined> => (await messageThemes()).find((t) => t.name === name)

test.describe('The entry rail’s menu', () => {
  test('Rename on a message theme asks for the name, renames the record at once, and a later Save keeps the new name', async () => {
    const before = (await messageThemes()).find((t) => t.id === MTHEME_B)?.updatedAt ?? 0
    const scope = await openMessageEditor(MTHEME_A)
    await contextMenu(entry(scope, MTHEME_B))
    await menuItem('Rename').click()
    const dialog = h.page.getByRole('dialog', { name: 'Rename message theme' })
    await expect(dialog.getByLabel('Name')).toHaveValue(`${P} Message B`)
    await dialog.getByLabel('Name').fill(`${P} Other B`)
    await dialog.getByLabel('Name').press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect.poll(async () => (await messageThemes()).find((t) => t.id === MTHEME_B)?.name).toBe(`${P} Other B`)
    await expect(entry(scope, MTHEME_B)).toHaveAttribute('aria-label', `${P} Other B`)
    expect(await edited(scope).count(), 'a rename counted as unsaved work').toBe(0)
    expect((await messageThemes()).find((t) => t.id === MTHEME_B)?.updatedAt, 'a rename did not touch updatedAt').toBeGreaterThan(before)

    // The entry in view: its draft takes the name, so Save does not put the old one back.
    await contextMenu(entry(scope, MTHEME_A))
    await menuItem('Rename').click()
    const again = h.page.getByRole('dialog', { name: 'Rename message theme' })
    await again.getByLabel('Name').fill(`${P} Other A`)
    await again.getByRole('button', { name: 'Rename' }).click()
    await expect(entry(scope, MTHEME_A)).toHaveAttribute('aria-label', `${P} Other A`)
    await tool(scope, 'Text box').click()
    await saveNow(h.page)
    await expect(toast(`Saved “${P} Other A”`)).toBeVisible()
    const saved = (await snapshot()).messageThemes.find((t) => t.id === MTHEME_A)
    expect(saved?.name).toBe(`${P} Other A`)
    expect(saved?.slide.layers, 'the edit was not saved with the new name').toHaveLength(2)
  })

  test('Duplicate on a message theme saves a copy of it as it stands here, unsaved changes and all, and opens it', async () => {
    const scope = await openMessageEditor(MTHEME_A)
    await tool(scope, 'Text box').click()
    await expect(edited(scope)).toBeVisible()
    await contextMenu(entry(scope, MTHEME_A))
    await menuItem('Duplicate').click()

    await expect.poll(async () => (await messageThemeNamed(`${P} Message A copy`))?.id, 'no copy was made').toBeTruthy()
    const copy = (await messageThemeNamed(`${P} Message A copy`))!
    expect(copy.slide.layers, 'the copy left the unsaved layer behind').toHaveLength(2)
    expect(copy.slide.layers.map((l) => l.id), 'the copy shares layers with the original').not.toContain(`${MTHEME_A}-words`)
    await expect(entry(scope, copy.id)).toHaveAttribute('aria-current', 'true')
    await expect(entry(scope, MTHEME_A), 'the original lost its draft').toHaveAttribute('data-dirty', 'true')
    expect((await snapshot()).messageThemes.find((t) => t.id === MTHEME_A)?.slide.layers, 'the original was saved by the copy').toHaveLength(1)
  })

  test('Delete on a message theme names the messages that will move, can be cancelled, and then removes it', async () => {
    const scope = await openMessageEditor(MTHEME_B)
    await contextMenu(entry(scope, MTHEME_A))
    await menuItem('Delete').click()
    const dialog = h.page.getByRole('dialog', { name: `Delete “${P} Message A”?` })
    await expect(dialog.getByText('1 message will use the first theme left.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect((await messageThemes()).some((t) => t.id === MTHEME_A), 'Cancel deleted it').toBe(true)

    await contextMenu(entry(scope, MTHEME_A))
    await menuItem('Delete').click()
    await h.page.getByRole('dialog', { name: `Delete “${P} Message A”?` }).getByRole('button', { name: 'Delete' }).click()
    await expect.poll(async () => (await messageThemes()).some((t) => t.id === MTHEME_A)).toBe(false)
    await expect(entry(scope, MTHEME_A)).toHaveCount(0)
    await expect(entry(scope, MTHEME_B), 'the editor left the entry it was on').toHaveAttribute('aria-current', 'true')

    // One no message uses says nothing about messages.
    await contextMenu(entry(scope, MTHEME_B))
    await menuItem('Delete').click()
    const last = h.page.getByRole('dialog', { name: `Delete “${P} Message B”?` })
    await expect(last.getByText('This cannot be undone.')).toBeVisible()
    await expect(last.getByText(/will use the first theme/)).toHaveCount(0)
    await last.getByRole('button', { name: 'Delete' }).click()
    await expect.poll(async () => (await messageThemes()).some((t) => t.id === MTHEME_B)).toBe(false)
    await expect(entry(scope, MTHEME_B)).toHaveCount(0)
  })

  test('Duplicate on a theme makes "name copy", a theme of its own, and opens it', async () => {
    const scope = await openThemeEditor(THEME_A)
    await contextMenu(entry(scope, THEME_A))
    await menuItem('Duplicate').click()

    await expect.poll(async () => (await themesNow()).some((t) => t.name === `${P} Theme A copy`), 'no copy was made').toBe(true)
    const copy = (await themesNow()).find((t) => t.name === `${P} Theme A copy`)!
    expect(copy.system).toBe(false)
    expect(copy.id).not.toBe(THEME_A)
    expect(copy.layers, 'the copy lost the theme’s layers').toHaveLength(1)
    expect(copy.background).toMatchObject({ type: 'solid', value: '#202020' })
    await expect(entry(scope, copy.id)).toHaveAttribute('aria-current', 'true')
    await expect(entry(scope, THEME_A)).toBeVisible()
  })

  test('Delete on a theme asks, then removes it from the library and the rail', async () => {
    const scope = await openThemeEditor(THEME_A)
    await contextMenu(entry(scope, THEME_B))
    await menuItem('Delete').click()
    const dialog = h.page.getByRole('dialog', { name: `Delete “${P} Theme B”?` })
    await expect(dialog.getByText('This cannot be undone.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Delete' }).click()
    await expect.poll(async () => (await themesNow()).some((t) => t.id === THEME_B)).toBe(false)
    await expect(entry(scope, THEME_B)).toHaveCount(0)
    await expect(entry(scope, THEME_A), 'the editor moved off the theme it was on').toHaveAttribute('aria-current', 'true')
  })

  test('Export… on a theme writes its unsaved changes first, then exports and says where', async () => {
    const scope = await openThemeEditor(THEME_A)
    await row(scope, `${THEME_A}-box`).locator('button[class*="layerMain"]').click()
    await h.page.keyboard.press('Delete')
    await expect(row(scope, `${THEME_A}-box`)).toHaveCount(0)
    await expect(edited(scope)).toBeVisible()

    await contextMenu(entry(scope, THEME_A))
    await menuItem('Export…').click()
    await expect(toast(/^Exported .+\.astheme/)).toBeVisible()
    await expect(unsaved(scope), 'the export left the changes unsaved').toHaveCount(0)
    expect((await snapshot()).themes.find((t) => t.id === THEME_A)?.layers, 'the export read the old theme').toHaveLength(0)
  })
})

/* --------------------------------------------------------- Layer list */

const pick = (scope: Locator, id: string, modifiers: Array<'Shift' | 'ControlOrMeta'> = []): Promise<void> =>
  row(scope, id).locator('button[class*="layerMain"]').click({ modifiers })
const eye = (scope: Locator, id: string): Locator => row(scope, id).locator('button[class*="eyeBtn"]')

/** How many elements the canvas stacks at a point of the slide: a layer drawn there adds to the count. */
async function stackAt(x: number, y: number): Promise<number> {
  const at = await onScreen(x, y)
  return h.page.evaluate(({ px, py }) => {
    const clip = document.querySelector('[class*="frameClip"]')
    return document.elementsFromPoint(px, py).filter((el) => clip?.contains(el) && el !== clip).length
  }, { px: at.x, py: at.y })
}

test.describe('The layer list', () => {
  test('Ctrl-click adds a layer to the pick and takes it out again', async () => {
    const scope = await openItemEditor()
    await pick(scope, `${P}-words`)
    expect(await pickedRows(scope)).toEqual([`${P}-words`])

    await pick(scope, `${P}-b`, ['ControlOrMeta'])
    expect(await pickedRows(scope), 'Ctrl-click replaced the pick').toEqual([`${P}-words`, `${P}-b`])
    await pick(scope, `${P}-a`, ['ControlOrMeta'])
    expect(await pickedRows(scope)).toEqual([`${P}-words`, `${P}-a`, `${P}-b`])

    await pick(scope, `${P}-words`, ['ControlOrMeta'])
    expect(await pickedRows(scope), 'Ctrl-click on a picked layer did not drop it').toEqual([`${P}-a`, `${P}-b`])
    await pick(scope, `${P}-b`, ['ControlOrMeta'])
    await pick(scope, `${P}-a`, ['ControlOrMeta'])
    expect(await pickedRows(scope), 'nothing may stay picked after the last is dropped').toEqual([])
  })

  test('Shift-click takes the run from the layer last clicked plainly', async () => {
    const scope = await openItemEditor()
    await pick(scope, `${P}-words`)
    await pick(scope, `${P}-b`, ['Shift'])
    expect(await pickedRows(scope)).toEqual([`${P}-words`, `${P}-a`, `${P}-b`])

    // A plain click starts over, and is where the next run begins; it runs upward as well as down.
    await pick(scope, `${P}-b`)
    expect(await pickedRows(scope)).toEqual([`${P}-b`])
    await pick(scope, `${P}-a`, ['Shift'])
    expect(await pickedRows(scope), 'the run did not start at the layer clicked').toEqual([`${P}-a`, `${P}-b`])

    // A run is added to what was picked; it does not replace it.
    await pick(scope, `${P}-words`)
    await pick(scope, `${P}-b`, ['ControlOrMeta'])
    await pick(scope, `${P}-a`, ['Shift'])
    expect(await pickedRows(scope), 'the run dropped a layer that was picked already').toEqual([`${P}-words`, `${P}-a`, `${P}-b`])
  })

  test('the eye takes the layer off the canvas and the file keeps it hidden, and the eye on a hidden one brings it back', async () => {
    const scope = await openItemEditor()
    const withLayer = await stackAt(250, 600)
    await eye(scope, `${P}-a`).click()
    await expect(eye(scope, `${P}-a`)).toHaveAttribute('aria-pressed', 'true')
    await expect(eye(scope, `${P}-a`)).toHaveAccessibleName(`Show ${P} A`)
    expect(await stackAt(250, 600), 'the hidden layer was still drawn').toBeLessThan(withLayer)
    expect(await hiddenIds(scope)).toEqual([`${P}-a`])
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].layers.find((l) => l.id === `${P}-a`)?.visible).toBe(false)

    await eye(scope, `${P}-a`).click()
    expect(await stackAt(250, 600), 'showing it again did not draw it').toBe(withLayer)
    expect(await hiddenIds(scope)).toEqual([])
  })
})

test.describe('The layer menu', () => {
  test('Rename asks for a name, puts it on the row, and the file keeps it', async () => {
    const scope = await openItemEditor()
    await contextMenu(row(scope, `${P}-a`))
    await menuItem('Rename').click()
    const dialog = h.page.getByRole('dialog', { name: 'Rename layer' })
    await expect(dialog.getByLabel('Layer name')).toHaveValue(`${P} A`)
    await dialog.getByLabel('Layer name').fill('Backdrop')
    await dialog.getByLabel('Layer name').press('Enter')
    await expect(dialog).toHaveCount(0)
    expect(await layerNames(scope)).toEqual([`${P} words`, 'Backdrop', `${P} B`])
    await expect(edited(scope)).toBeVisible()
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides[0].layers.map((l) => l.name)).toEqual([`${P} words`, 'Backdrop', `${P} B`])

    // With two picked there is no one name to ask for.
    await pick(scope, `${P}-words`)
    await pick(scope, `${P}-b`, ['ControlOrMeta'])
    await contextMenu(row(scope, `${P}-b`))
    await expect(menuItem('Rename')).toBeDisabled()
    await h.page.keyboard.press('Escape')
  })

  test('the four restacking entries move the layer in the saved order and are off where there is nowhere to go', async () => {
    const scope = await openItemEditor()
    const order = async (): Promise<string[]> => layerIds(scope)
    const savedOrder = async (): Promise<string[]> => (await savedItem()).slides[0].layers.map((l) => l.id)
    const [words, a, b] = [`${P}-words`, `${P}-a`, `${P}-b`]

    // The bottom layer cannot go further down, and the top one cannot go further up.
    await contextMenu(row(scope, words))
    await expect(menuItem('Send backward')).toBeDisabled()
    await expect(menuItem('Send to back')).toBeDisabled()
    await expect(menuItem('Bring forward')).toBeEnabled()
    await h.page.keyboard.press('Escape')
    await contextMenu(row(scope, b))
    await expect(menuItem('Bring forward')).toBeDisabled()
    await expect(menuItem('Bring to front')).toBeDisabled()
    await h.page.keyboard.press('Escape')

    await contextMenu(row(scope, a))
    await menuItem('Bring to front').click()
    expect(await order()).toEqual([words, b, a])
    await contextMenu(row(scope, a))
    await menuItem('Send backward').click()
    expect(await order()).toEqual([words, a, b])
    await contextMenu(row(scope, b))
    await menuItem('Send to back').click()
    expect(await order()).toEqual([b, words, a])
    await contextMenu(row(scope, b))
    await menuItem('Bring forward').click()
    expect(await order()).toEqual([words, b, a])

    await saveNow(h.page)
    await expect.poll(savedOrder).toEqual([words, b, a])
  })

  test('Hide and Show follow the pick: a mix is shown first, and a pick that is all showing is hidden', async () => {
    const scope = await openItemEditor()
    await contextMenu(row(scope, `${P}-a`))
    await menuItem(/^Hide/).click()
    expect(await hiddenIds(scope)).toEqual([`${P}-a`])

    // Both picked, one hidden: the entry says Show, and shows the hidden one without hiding the other.
    await pick(scope, `${P}-a`)
    await pick(scope, `${P}-b`, ['ControlOrMeta'])
    await contextMenu(row(scope, `${P}-a`))
    await expect(menuItem(/^Show/)).toBeVisible()
    await menuItem(/^Show/).click()
    expect(await hiddenIds(scope)).toEqual([])

    // Now both are showing, so the same entry hides both.
    await contextMenu(row(scope, `${P}-a`))
    await menuItem(/^Hide/).click()
    expect(await hiddenIds(scope)).toEqual([`${P}-a`, `${P}-b`])
    await saveNow(h.page)
    await expect
      .poll(async () => (await savedItem()).slides[0].layers.filter((l) => !l.visible).map((l) => l.id))
      .toEqual([`${P}-a`, `${P}-b`])
  })
})

/* -------------------------------------------------------------- Notes */

const notesPane = (scope: Locator): Locator => scope.getByTestId('slide-notes')
const notesGrip = (scope: Locator): Locator => scope.getByRole('separator', { name: 'Resize the notes' })
const notesBox = (scope: Locator): Locator => scope.getByRole('textbox', { name: 'Slide notes' })
/** The height the pane was given, which is what the editor remembers, not what the window had room to draw. */
const notesHeight = (scope: Locator): Promise<number> => notesPane(scope).evaluate((el) => parseFloat((el as HTMLElement).style.height))
const rememberedNotesHeight = (): Promise<number | null> =>
  h.page.evaluate(() => {
    try {
      return (JSON.parse(window.localStorage.getItem('autosermon.editor.prefs') ?? '{}') as { notesHeight?: number }).notesHeight ?? null
    } catch {
      return null
    }
  })

async function dragGrip(scope: Locator, dy: number): Promise<void> {
  const box = await notesGrip(scope).boundingBox()
  if (!box) throw new Error('the notes grip is not on screen')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await h.page.mouse.move(x, y)
  await h.page.mouse.down()
  await h.page.mouse.move(x, y + dy / 2, { steps: 4 })
  await h.page.mouse.move(x, y + dy, { steps: 4 })
  await h.page.mouse.up()
}

test.describe('The notes', () => {
  test('dragging the grip up gives the notes room, down gives it back, and the limits hold', async () => {
    const scope = await openItemEditor()
    expect(await notesHeight(scope)).toBe(120)

    await dragGrip(scope, -60)
    await expect.poll(() => notesHeight(scope), 'dragging up did not grow the notes').toBe(180)
    expect(await rememberedNotesHeight(), 'the height is not remembered').toBe(180)
    await dragGrip(scope, 40)
    await expect.poll(() => notesHeight(scope)).toBe(140)

    // The grip's own position moves with the pane, so far is enough to reach each stop.
    await dragGrip(scope, -400)
    await expect.poll(() => notesHeight(scope), 'the notes grew past their largest').toBe(420)
    await dragGrip(scope, 400)
    await expect.poll(() => notesHeight(scope), 'the notes shrank past their smallest').toBe(72)
    expect(await rememberedNotesHeight()).toBe(72)
  })

  test('a double-click on the grip folds the notes to the smallest and opens them to a comfortable size', async () => {
    const scope = await openItemEditor()
    await notesGrip(scope).dblclick()
    await expect.poll(() => notesHeight(scope), 'a double-click did not fold the notes').toBe(72)
    await notesGrip(scope).dblclick()
    await expect.poll(() => notesHeight(scope), 'a double-click on the folded notes did not open them').toBe(160)
    await notesGrip(scope).dblclick()
    await expect.poll(() => notesHeight(scope)).toBe(72)
  })

  test('the notes of one slide are not another’s, and a Props editor has none', async () => {
    const scope = await openItemEditor()
    await notesBox(scope).fill('first slide notes')
    await slideRows(scope).nth(1).click()
    await expect(notesBox(scope), 'the notes followed the slide change').toHaveValue('')
    await notesBox(scope).fill('second slide notes')
    await slideRows(scope).nth(0).click()
    await expect(notesBox(scope)).toHaveValue('first slide notes')
    await saveNow(h.page)
    await expect.poll(async () => (await savedItem()).slides.map((s) => s.notes)).toEqual(['first slide notes', 'second slide notes'])

    await h.page.evaluate(() => (window as unknown as Win).__STORE__.getState().closeOverlays())
    await expect(editor()).toHaveCount(0)
    const props = await openPropEditor()
    await expect(props.getByRole('button', { name: 'Undo' })).toBeVisible()
    await expect(notesPane(props), 'a prop has no notes to keep').toHaveCount(0)
  })

  test('a burst of typing is one step to undo, and a pause starts the next', async () => {
    const scope = await openItemEditor()
    const undo = scope.getByRole('button', { name: 'Undo' })
    const redo = scope.getByRole('button', { name: 'Redo' })
    await notesBox(scope).click()
    await notesBox(scope).pressSequentially('hello there', { delay: 15 })
    await expect(notesBox(scope)).toHaveValue('hello there')
    await undo.click()
    await expect(notesBox(scope), 'a burst of typing took more than one Undo').toHaveValue('')
    await expect(undo, 'there was more to undo').toBeDisabled()
    await redo.click()
    await expect(notesBox(scope)).toHaveValue('hello there')

    // A pause longer than the burst window makes the next words a step of their own.
    await notesBox(scope).click()
    await h.page.waitForTimeout(700)
    await notesBox(scope).pressSequentially('!!!', { delay: 15 })
    await expect(notesBox(scope)).toHaveValue('hello there!!!')
    await undo.click()
    await expect(notesBox(scope), 'the pause did not split the steps').toHaveValue('hello there')
    await undo.click()
    await expect(notesBox(scope)).toHaveValue('')
  })
})

/* ------------------------------------- pictures and videos from the media window */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)
const MEDIA_DIR = mkdtempSync(join(tmpdir(), 'autosermon-113-'))
let pictureA: MediaAsset
let pictureB: MediaAsset
let clip: MediaAsset

async function bringIn(name: string, bytes: Buffer): Promise<MediaAsset> {
  const file = join(MEDIA_DIR, name)
  writeFileSync(file, bytes)
  const [asset] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  if (!asset) throw new Error(`${name} did not import`)
  return asset
}

const mediaWindow = (title: 'Choose media'): Locator => h.page.getByRole('dialog', { name: title })
const cellOf = (modal: Locator, asset: MediaAsset): Locator => modal.locator(`button[title^="${asset.name} ·"]`)
/** How many times these words were toasted: the same words said again count up on one toast (data-count). */
const toastCount = (text: string): Promise<number> =>
  h.page
    .locator('[data-toast-stack] [role="status"]')
    .filter({ hasText: text })
    .evaluateAll((els) => els.reduce((n, el) => n + Number(el.getAttribute('data-count') ?? 1), 0))

/** Opens the library of a media window that is already up, and takes the file in the cell. */
async function takeFromLibrary(title: 'Choose media', asset: MediaAsset): Promise<void> {
  const modal = mediaWindow(title)
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: 'Media library' }).click()
  await cellOf(modal, asset).click()
  await modal.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(modal).toHaveCount(0)
}

const rightPane = (scope: Locator): Locator => scope.locator('[class*="rightPane"]')
const panelTab = (scope: Locator, label: string): Locator => rightPane(scope).getByRole('button', { name: label, exact: true })
/**
 * The item with a plain background on its first slide, open on the Slide tab.
 * The kind buttons wait for a background, and ticking Fill on a slide with
 * none does nothing today (an inspector fault, in the inspectors' list).
 */
async function openItemWithBackground(): Promise<Locator> {
  const item = seedItem()
  item.slides[0] = { ...item.slides[0], background: { type: 'solid', value: '#123456' } }
  await invoke(h.page, 'library:saveItem', item)
  await refresh()
  const scope = await openItemEditor()
  await panelTab(scope, 'Slide').click()
  return scope
}
const chooseMedia = (scope: Locator): Locator => rightPane(scope).getByRole('button', { name: 'Choose media…' })
const slideLayers = async (index = 0): Promise<Layer[]> => (await savedItem()).slides[index].layers

test.describe('Pictures and videos from the media window', () => {
  test.beforeAll(async () => {
    pictureA = await bringIn('113-picture-a.png', Buffer.concat([PNG, Buffer.from('113a')]))
    pictureB = await bringIn('113-picture-b.png', Buffer.concat([PNG, Buffer.from('113b')]))
    clip = await bringIn('113-clip.mp4', Buffer.from('113 clip, not a real film'))
    expect(clip.kind, 'the fixture clip did not import as a video').toBe('video')
    await refresh()
  })

  test.afterAll(async () => {
    for (const a of [pictureA, pictureB, clip]) if (a) await invoke(h.page, 'media:delete', a.id).catch(() => undefined)
  })

  test('the Media tool lists pictures and videos, and Add stays off until a file is picked', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Media').click()
    const modal = mediaWindow('Choose media')
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: 'Media library' }).click()
    await expect(cellOf(modal, pictureA)).toBeVisible()
    await expect(cellOf(modal, pictureB)).toBeVisible()
    // One Media layer, as ProPresenter's: pictures and videos are both offered.
    await expect(cellOf(modal, clip), 'a video was not offered').toBeVisible()
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
    await cellOf(modal, pictureA).click()
    await expect(cellOf(modal, pictureA)).toHaveAttribute('aria-pressed', 'true')
    await expect(modal.getByRole('button', { name: 'Add', exact: true })).toBeEnabled()
    // The sources are the ones the screens can show from: no Web.
    await modal.getByRole('button', { name: '← Back' }).click()
    await expect(modal.getByRole('button', { name: /^Web/ })).toHaveCount(0)
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await expect(modal).toHaveCount(0)
    expect(await layerIds(scope), 'Cancel added a layer').toHaveLength(3)
    expect(await edited(scope).count(), 'Cancel made unsaved work').toBe(0)
  })

  test('a picture picked with the Media tool becomes a picture layer of the slide, and not a slide or an item', async () => {
    const scope = await openItemEditor()
    const before = await layerIds(scope)
    const itemsBefore = (await snapshot()).items.length
    const told = await toastCount(`Added ${pictureA.name}.`)

    await tool(scope, 'Media').click()
    await takeFromLibrary('Choose media', pictureA)

    await expect.poll(() => layerIds(scope)).toHaveLength(before.length + 1)
    await expect.poll(() => toastCount(`Added ${pictureA.name}.`), 'the pick was not announced').toBeGreaterThan(told)
    const made = (await layerIds(scope)).find((id) => !before.includes(id)) as string
    await expect(row(scope, made), 'the new layer is not the selection').toHaveAttribute('data-selected', 'true')
    await expect(edited(scope)).toBeVisible()

    await saveNow(h.page)
    await expect.poll(async () => (await slideLayers()).length).toBe(before.length + 1)
    const saved = (await slideLayers()).find((l) => l.id === made)
    expect(saved, 'the new layer was not saved').toMatchObject({ kind: 'image', assetId: pictureA.id, url: null, visible: true })
    const item = await savedItem()
    expect(item.slides.length, 'a slide was added for the picture').toBe(2)
    expect(item.slides[1].layers.map((l) => l.id), 'the other slide changed').toEqual([`${P}-words2`])
    expect((await snapshot()).items.length, 'an item was made for the picture').toBe(itemsBefore)
  })

  test('the pick goes to the slide that is selected when the window closes, and a double-click takes a file at once', async () => {
    const scope = await openItemEditor()
    await slideRows(scope).nth(1).click()
    await expect(slideRows(scope).nth(1)).toHaveAttribute('data-selected', 'true')

    await tool(scope, 'Media').click()
    const modal = mediaWindow('Choose media')
    await modal.getByRole('button', { name: 'Media library' }).click()
    await cellOf(modal, pictureB).dblclick()
    await expect(modal).toHaveCount(0)

    await expect.poll(() => layerIds(scope)).toHaveLength(2)
    await saveNow(h.page)
    await expect.poll(async () => (await slideLayers(1)).length).toBe(2)
    expect((await slideLayers(1)).at(-1), 'the picture is not on the slide that was open').toMatchObject({ kind: 'image', assetId: pictureB.id })
    expect(await slideLayers(0), 'the first slide changed').toHaveLength(3)
  })

  test('a video picked with the Media tool becomes a video layer that plays on a loop, with its sound', async () => {
    const scope = await openItemEditor()
    const before = await layerIds(scope)
    await tool(scope, 'Media').click()
    const modal = mediaWindow('Choose media')
    await expect(modal).toBeVisible()
    await modal.getByRole('button', { name: 'Media library' }).click()
    await expect(cellOf(modal, clip)).toBeVisible()
    await expect(cellOf(modal, pictureA), 'a picture was not offered').toBeVisible()
    await cellOf(modal, clip).click()
    await modal.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(modal).toHaveCount(0)

    await expect.poll(() => layerIds(scope)).toHaveLength(before.length + 1)
    const made = (await layerIds(scope)).find((id) => !before.includes(id)) as string
    await saveNow(h.page)
    await expect.poll(async () => (await slideLayers()).length).toBe(before.length + 1)
    expect((await slideLayers()).find((l) => l.id === made)).toMatchObject({
      kind: 'video',
      assetId: clip.id,
      url: null,
      loop: true,
      autoplay: true,
      // A video placed on a slide was silent unless Play sound was ticked (user, Nov 2026).
      muted: false
    })
    expect((await savedItem()).slides.length, 'a slide was added for the video').toBe(2)
  })

  test('Choose media… on a picture layer swaps its file and adds no layer', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Media').click()
    await takeFromLibrary('Choose media', pictureA)
    await expect.poll(() => layerIds(scope)).toHaveLength(4)
    const picture = (await layerIds(scope))[3]
    await expect(row(scope, picture)).toHaveAttribute('data-selected', 'true')
    await expect(scope.locator('select[title="Media library asset"]')).toHaveValue(pictureA.id)

    const replacedBefore = await toastCount(`Replaced with ${pictureB.name}.`)
    await chooseMedia(scope).click()
    await takeFromLibrary('Choose media', pictureB)

    await expect(scope.locator('select[title="Media library asset"]'), 'the Layer tab still names the old file').toHaveValue(pictureB.id)
    expect(await layerIds(scope), 'the swap added a layer').toHaveLength(4)
    // Said as it happened: a swap is not an addition.
    await expect.poll(() => toastCount(`Replaced with ${pictureB.name}.`)).toBeGreaterThan(replacedBefore)
    await saveNow(h.page)
    await expect
      .poll(async () => (await slideLayers()).find((l) => l.id === picture), 'the new file was not saved')
      .toMatchObject({ kind: 'image', assetId: pictureB.id, url: null })
    expect(await slideLayers()).toHaveLength(4)
  })

  test('Choose media… on a video layer swaps its video the same way', async () => {
    const other = await bringIn('113-clip-two.mp4', Buffer.from('113 second clip, not a real film either'))
    try {
      const scope = await openItemEditor()
      await tool(scope, 'Media').click()
      await takeFromLibrary('Choose media', clip)
      await expect.poll(() => layerIds(scope)).toHaveLength(4)
      const video = (await layerIds(scope))[3]
      await expect(scope.locator('select[title="Media library asset"]')).toHaveValue(clip.id)

      await chooseMedia(scope).click()
      await takeFromLibrary('Choose media', other)
      await expect(scope.locator('select[title="Media library asset"]')).toHaveValue(other.id)
      expect(await layerIds(scope)).toHaveLength(4)
      await saveNow(h.page)
      await expect
        .poll(async () => (await slideLayers()).find((l) => l.id === video))
        .toMatchObject({ kind: 'video', assetId: other.id })
    } finally {
      await invoke(h.page, 'media:delete', other.id).catch(() => undefined)
    }
  })

  test('Choose media… on a picture layer takes a video, and the layer becomes a video in the same place', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Media').click()
    await takeFromLibrary('Choose media', pictureA)
    await expect.poll(() => layerIds(scope)).toHaveLength(4)
    const layer = (await layerIds(scope))[3]

    await chooseMedia(scope).click()
    await takeFromLibrary('Choose media', clip)
    await expect(scope.locator('select[title="Media library asset"]')).toHaveValue(clip.id)
    expect(await layerIds(scope), 'the swap added a layer').toHaveLength(4)
    await saveNow(h.page)
    await expect
      .poll(async () => (await slideLayers()).find((l) => l.id === layer), 'the layer did not become a video')
      .toMatchObject({ kind: 'video', assetId: clip.id, name: 'Video', muted: false })

    // And back from the Layer tab's list: a picture chosen there makes it a picture again.
    await scope.locator('select[title="Media library asset"]').selectOption(pictureA.id)
    await saveNow(h.page)
    await expect
      .poll(async () => (await slideLayers()).find((l) => l.id === layer), 'the list did not make it a picture again')
      .toMatchObject({ kind: 'image', assetId: pictureA.id, name: 'Image', muted: true })
  })

  test('Choose media… under Slide sets the background to the file, and no layer is added', async () => {
    const scope = await openItemWithBackground()
    // One Media choice, as on a layer: it starts on the library's first picture or video; the pick is for another.
    await rightPane(scope).getByRole('button', { name: 'Media', exact: true }).click()
    const library = scope.locator('select[title="Background from the media library"]')
    const first = await library.inputValue()
    expect(first, 'Media started on no file').not.toBe('')
    const wanted = first === pictureA.id ? pictureB : pictureA

    const setBefore = await toastCount(`Background set to ${wanted.name}.`)
    await chooseMedia(scope).click()
    await takeFromLibrary('Choose media', wanted)

    await expect(library, 'the background still names the old file').toHaveValue(wanted.id)
    expect(await layerIds(scope), 'the background pick added a layer').toHaveLength(3)
    await expect.poll(() => toastCount(`Background set to ${wanted.name}.`)).toBeGreaterThan(setBefore)
    await saveNow(h.page)
    await expect
      .poll(async () => (await savedItem()).slides[0].background, 'the background was not saved')
      .toMatchObject({ type: 'image', assetId: wanted.id, value: '', fit: 'cover' })
    expect(await slideLayers()).toHaveLength(3)
    expect((await savedItem()).slides[1].background.type, 'the other slide changed').not.toBe('image')
  })

  test('Choose media… under Slide takes a clip as a muted loop that starts on its own', async () => {
    const scope = await openItemWithBackground()
    await rightPane(scope).getByRole('button', { name: 'Media', exact: true }).click()
    await chooseMedia(scope).click()
    await takeFromLibrary('Choose media', clip)
    await expect(scope.locator('select[title="Background from the media library"]')).toHaveValue(clip.id)
    await saveNow(h.page)
    await expect
      .poll(async () => (await savedItem()).slides[0].background)
      .toMatchObject({ type: 'video', assetId: clip.id, value: '', loop: true, autoplay: true, muted: true })
  })

  /*
   * The Web source made slides from YouTube, Vimeo and file links that were
   * blank on every screen: the screens show only files in the media library.
   * It is not offered until a link can be brought into the library.
   */
  test('no media window offers a Web source', async () => {
    const scope = await openItemEditor()
    await tool(scope, 'Media').click()
    const modal = mediaWindow('Choose media')
    await expect(modal).toBeVisible()
    await expect(modal.getByRole('button', { name: 'Upload' })).toBeVisible()
    await expect(modal.getByRole('button', { name: /^Web/ })).toHaveCount(0)
    await expect(modal.getByLabel('Media URL')).toHaveCount(0)
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await expect(modal).toHaveCount(0)

    await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ mediaModal: 'media' }))
    // Inside the editor a pick goes on the slide, so the window says Choose.
    const add = h.page.getByRole('dialog', { name: 'Choose media' })
    await expect(add.getByRole('button', { name: 'Network' })).toBeVisible()
    await expect(add.getByRole('button', { name: /^Web/ })).toHaveCount(0)
    await add.getByRole('button', { name: 'Cancel' }).click()
    await expect(add).toHaveCount(0)
  })

  test('a file dropped on the media window goes on the slide, and stays out of the media dock', async () => {
    const scope = await openItemEditor()
    const before = await layerIds(scope)
    await tool(scope, 'Media').click()
    const modal = mediaWindow('Choose media')
    await modal.getByRole('button', { name: 'Media library' }).click()
    const search = '113 nothing is called this'
    await modal.getByLabel('Search the media library').fill(search)
    // No grid is drawn here, and the drop used to be taken only by the grid.
    const empty = modal.getByText(`Nothing matches “${search}”`)
    await expect(empty).toBeVisible()

    const name = `113-dropped-${Date.now()}.png`
    const file = join(MEDIA_DIR, name)
    writeFileSync(file, Buffer.concat([PNG, Buffer.from('113 dropped')]))
    // A file on the disk, as a drag from the desktop carries one.
    await h.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'e2e-113-drop'
      input.style.display = 'none'
      document.body.append(input)
    })
    await h.page.setInputFiles('#e2e-113-drop', file)
    const dt = await h.page.evaluateHandle(() => {
      const carried = new DataTransfer()
      carried.items.add((document.getElementById('e2e-113-drop') as HTMLInputElement).files![0])
      return carried
    })
    const importedBefore = await toastCount('Imported 1 file')
    const urlsBefore = new Set(Object.keys(await invoke<Record<string, string>>(h.page, 'media:urls')))
    try {
      await empty.dispatchEvent('dragover', { dataTransfer: dt })
      await empty.dispatchEvent('drop', { dataTransfer: dt })
      // On the slide at once, as an uploaded file goes: kept out of the library list, it could not be picked there.
      await expect.poll(() => layerIds(scope), { message: 'the dropped file did not go on the slide' }).toHaveLength(before.length + 1)
      await expect(modal).toBeHidden()
      const media = await storeState<MediaAsset[]>(h.page, 'media')
      // In the store's list of every file, marked as the slide's own: the dock and the pickers leave those out.
      const dropped = media.find((a) => a.name.startsWith(name.replace(/\.png$/, '')))
      expect(dropped?.internal, 'a picture added for a slide landed in the media dock').toBe(true)
      // The slide still has it to draw: every window's address map holds it, and the dock's list does not.
      const fresh = Object.keys(await invoke<Record<string, string>>(h.page, 'media:urls')).filter((id) => !urlsBefore.has(id))
      expect(fresh, 'the dropped file has no address for the slide to draw it from').toHaveLength(1)
      expect(fresh).toEqual([dropped!.id])
      expect(await toastCount('Imported 1 file')).toBe(importedBefore)
    } finally {
      await h.page.evaluate(() => document.getElementById('e2e-113-drop')?.remove())
      await h.page.evaluate(() => window.__STORE__.getState().setOverlay({ mediaModal: null }))
    }
  })

  test('a picture picked in the message theme editor lands in the theme, not in the service', async () => {
    const scope = await openMessageEditor()
    const before = await layerIds(scope)
    const itemBefore = await savedItem()
    await tool(scope, 'Media').click()
    await takeFromLibrary('Choose media', pictureB)
    await expect.poll(() => layerIds(scope)).toHaveLength(before.length + 1)
    await expect(edited(scope)).toBeVisible()
    await saveNow(h.page)
    await expect
      .poll(async () => (await snapshot()).messageThemes.find((t) => t.id === MTHEME_A)?.slide.layers.length)
      .toBe(before.length + 1)
    const saved = (await snapshot()).messageThemes.find((t) => t.id === MTHEME_A)?.slide.layers.at(-1)
    expect(saved).toMatchObject({ kind: 'image', assetId: pictureB.id })
    expect((await savedItem()).slides.length, 'the presentation changed').toBe(itemBefore.slides.length)
  })
})

/* @@next@@ */
