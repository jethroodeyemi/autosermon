/**
 * What the editor and the desk gained in the release round, driven the way an
 * operator drives them and read back from the library, the canvas and the
 * audience window.
 *
 *   - The library and search rows carry no colour dot (it meant nothing).
 *   - Quick timer (Shift+Space): a length, Start, and the countdown runs.
 *   - A layer locked from its row or its menu stays where it is: no handles,
 *     no Delete, no fields, no Select All; unlocked, it moves again.
 *   - Rotation, typed or turned with the handle (Shift for 15° steps), on the
 *     canvas and on the screens; a turned box resizes from its far side.
 *   - A theme keeps its words' opacity, turn and entrance, and gives them to
 *     the slides that wear it.
 *   - Edits the library could not take survive the app being killed: the next
 *     start offers them back (Open, Later, Discard, Discard all), the editor
 *     offers them under its header, and Save or Discard lets them go.
 *
 * A video's Play sound, Autoplay and Loop (layer and background) are in 116,
 * with the media fixtures; the assistant's side in the unit exercise and 108.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { invoke, launch, storeState, type Harness } from './helpers'
import { CANVAS, Rig, near, shapeLayer, slideOf, textLayer } from './editor-kit'
import { edited, refuseSaves, saveNow } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { EditorDraftRecord, Layer, ShapeLayer, TextLayer, Theme, TimerState } from '../../src/shared/types'

const P = 'e138'
const rig = new Rig(P)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await rig.start()
})

test.afterAll(async () => {
  await rig.stop()
})

/* ------------------------------------------------------------ reading */

const page = () => rig.page
const store = <T>(path: string): Promise<T> => storeState<T>(page(), path)
const handles = (): Locator => page().locator('[data-editor-handle]')
const rotateHandle = (): Locator => page().locator('[data-editor-rotate]')
const row = (id: string): Locator => page().locator(`[data-editor-layer="${id}"]`)
const pickedRows = (): Promise<string[]> =>
  page()
    .locator('[data-editor-layer][data-selected]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-editor-layer') ?? ''))
const unsaved = (): Locator => page().getByText('Unsaved changes', { exact: true })
const menuItem = (label: string): Locator => page().getByRole('menuitem', { name: label }).first()

/** The angle a computed transform turns by, in degrees clockwise (0 for none). */
const angleOf = (transform: string): number => {
  const m = /^matrix\(([^,]+),\s*([^,]+)/.exec(transform)
  if (!m) return 0
  return Math.round((Math.atan2(Number(m[2]), Number(m[1])) * 180) / Math.PI * 10) / 10
}

/** A point on the slide, in canvas units, where it is on the screen now. */
async function onScreen(x: number, y: number): Promise<{ x: number; y: number }> {
  const box = await page().locator(CANVAS).first().boundingBox()
  if (!box) throw new Error('the canvas is not on screen')
  const k = box.width / 1920
  return { x: box.x + x * k, y: box.y + y * k }
}

const centreOfBox = async (target: Locator): Promise<{ x: number; y: number }> => {
  const b = await target.boundingBox()
  if (!b) throw new Error('not on screen')
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

/* ---------------------------------------------------------- the dots */

test('the library and search rows carry no colour dot', async () => {
  await rig.putItem(`${P}-dots`, `${P} Dots`, [slideOf(`${P}-dots-0`, [textLayer(`${P}-dots-t`, 'Dots')])])
  await rig.store('setScreen', 'service')
  const names = page().locator('[class*="rowName"]')
  await expect(names.first()).toBeVisible()
  expect(await names.count()).toBeGreaterThan(0)
  // No row of the library keeps a dot beside its name.
  expect(await page().locator('button:has([class*="rowName"]) > [class*="dot"]').count()).toBe(0)

  await rig.store('setOverlay', { searchOpen: true })
  await page().keyboard.type(`${P} Dots`)
  const rows = page().locator('[class*="palRow"]')
  await expect(rows.filter({ hasText: `${P} Dots` }).first()).toBeVisible()
  expect(await rows.locator('[class*="palDot"]').count(), 'a search row kept its dot').toBe(0)
  await page().keyboard.press('Escape')
  await expect(rows).toHaveCount(0)
})

/* ------------------------------------------------------- quick timer */

test('Quick timer: Shift+Space, a length, Start, and the countdown runs', async () => {
  const timer = (): Promise<TimerState> => invoke<TimerState>(page(), 'timer:state')
  await invoke(page(), 'timer:reset')
  await rig.store('setScreen', 'service')
  await page().evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page().keyboard.press('Shift+Space')
  const dialog = page().getByRole('dialog', { name: 'Quick timer' })
  await expect(dialog).toBeVisible()
  const minutes = dialog.getByLabel('Minutes')
  await expect(minutes).toBeFocused()

  // A preset fills the length; Start runs a countdown of it, from any screen.
  await dialog.getByRole('button', { name: '3 min', exact: true }).click()
  await expect(minutes).toHaveValue('3')
  await expect(dialog.getByRole('button', { name: '3 min', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => {
    const t = await timer()
    return { mode: t.mode, duration: t.duration, running: t.running }
  }).toEqual({ mode: 'countdown', duration: 180, running: true })
  expect(await store<string>('screen'), 'Quick timer took the operator off the desk').toBe('service')

  // The last length comes back; a half minute, typed with a comma, replaces the one running.
  await page().keyboard.press('Shift+Space')
  await expect(dialog).toBeVisible()
  await expect(minutes).toHaveValue('3')
  await expect(dialog.getByText('Replaces the timer that is running')).toBeVisible()
  await minutes.fill('2,5')
  await minutes.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await timer()).duration).toBe(150)
  expect((await timer()).running).toBe(true)

  // Something that is not a length cannot be started; Escape leaves the timer as it is.
  await page().keyboard.press('Shift+Space')
  await minutes.fill('soon')
  await expect(dialog.getByRole('button', { name: 'Start', exact: true })).toBeDisabled()
  await page().keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect((await timer()).duration).toBe(150)
  await invoke(page(), 'timer:reset')
})

/* ------------------------------------------------------------- lock */

const LOCK_ITEM = `${P}-lock`
const WORDS = `${P}-words`
const BOX = `${P}-box`
const BOX_RECT = { x: 100, y: 100, w: 300, h: 200 }

test('a layer locked from its row stays put: no handles, no Delete, no fields, no Select All', async () => {
  await rig.putItem(LOCK_ITEM, `${P} Lock`, [
    slideOf(`${P}-lock-0`, [textLayer(WORDS, 'Locked words'), shapeLayer(BOX, 'rectangle', { ...BOX_RECT })])
  ])
  await rig.openEditor(LOCK_ITEM)

  const lock = row(BOX).getByRole('button', { name: `Lock ${BOX}`, exact: true })
  await expect(lock).toHaveAttribute('aria-pressed', 'false')
  await lock.click()
  const unlock = row(BOX).getByRole('button', { name: `Unlock ${BOX}`, exact: true })
  await expect(unlock).toHaveAttribute('aria-pressed', 'true')
  await expect(edited(page())).toBeVisible()

  // Picked, it has no handles to pull and no rotate handle, and its place cannot be typed.
  await rig.select(BOX)
  await expect(handles()).toHaveCount(0)
  await expect(rotateHandle()).toHaveCount(0)
  await rig.tab('Layer')
  for (const f of ['X', 'Y', 'Width', 'Height', 'Rotation']) await expect(rig.field(f), `${f} took a locked layer`).toBeDisabled()

  // A drag on the canvas does not move it.
  const inside = await onScreen(BOX_RECT.x + 150, BOX_RECT.y + 100)
  await page().mouse.move(inside.x, inside.y)
  await page().mouse.down()
  await page().mouse.move(inside.x + 120, inside.y + 80, { steps: 6 })
  await page().mouse.up()

  // Delete leaves it; Select All passes it by.
  await rig.select(BOX)
  await page().keyboard.press('Delete')
  await page().waitForTimeout(300) // an absence has to be waited for
  await expect(row(BOX)).toHaveCount(1)
  await page().locator(CANVAS).first().click({ position: { x: 5, y: 5 } })
  await page().keyboard.press('ControlOrMeta+a')
  await expect.poll(() => pickedRows()).toEqual([WORDS])

  // Its menu says Unlock, and has Delete off.
  await row(BOX).locator('button[class*="layerMain"]').click({ button: 'right' })
  await expect(menuItem('Unlock')).toBeVisible()
  await expect(menuItem('Delete')).toBeDisabled()
  await page().keyboard.press('Escape')

  await rig.save()
  expect(await rig.savedLayer(BOX)).toMatchObject({ locked: true, rect: BOX_RECT })
  expect((await rig.savedLayer(WORDS)).locked).toBe(false)

  // Unlocked from the menu, it moves and goes again.
  await row(BOX).locator('button[class*="layerMain"]').click({ button: 'right' })
  await menuItem('Unlock').click()
  await expect(row(BOX).getByRole('button', { name: `Lock ${BOX}`, exact: true })).toHaveAttribute('aria-pressed', 'false')
  await rig.select(BOX)
  await expect(handles()).toHaveCount(8)
  await expect(rig.field('X')).toBeEnabled()
  await rig.type(rig.field('X'), '140')
  await rig.save()
  expect(await rig.savedLayer(BOX)).toMatchObject({ locked: false, rect: { ...BOX_RECT, x: 140 } })
  await rig.select(BOX)
  await page().keyboard.press('Delete')
  await expect(row(BOX)).toHaveCount(0)
  await rig.save()
  expect((await rig.savedSlide()).layers.map((l) => l.id)).toEqual([WORDS])
})

/* --------------------------------------------------------- rotation */

const TURN_ITEM = `${P}-turn`
const TURN = `${P}-turn-box`
const TURN_RECT = { x: 760, y: 390, w: 400, h: 300 }

test('rotation: typed, turned with the handle in 15° steps, on the canvas and on the screens', async () => {
  await rig.putItem(TURN_ITEM, `${P} Turn`, [slideOf(`${P}-turn-0`, [shapeLayer(TURN, 'rectangle', { ...TURN_RECT })])])
  await rig.openEditor(TURN_ITEM)
  await rig.select(TURN)
  await rig.tab('Layer')
  const rotation = rig.field('Rotation')
  await expect(rotation).toHaveValue('0')

  // Typed: the box turns on the canvas, and the room gets the same turn.
  await rig.type(rotation, '30')
  await expect.poll(async () => angleOf((await rig.onCanvas(TURN)).wrap.transform)).toBe(30)
  await rig.push()
  expect((await rig.savedLayer(TURN)).rotation).toBe(30)
  expect(angleOf((await rig.onOutput(TURN)).wrap.transform)).toBe(30)

  // Past a half turn it reads the short way round.
  await rig.type(rotation, '200')
  await expect(rotation).toHaveValue('-160')
  await rig.save()
  expect((await rig.savedLayer(TURN)).rotation).toBe(-160)

  // Back to upright, then turned by the handle: with Shift held, pulled to the right of the centre, it is a quarter turn.
  await rig.type(rotation, '0')
  await expect(rotateHandle()).toHaveCount(1)
  const centre = await onScreen(TURN_RECT.x + TURN_RECT.w / 2, TURN_RECT.y + TURN_RECT.h / 2)
  const grip = await centreOfBox(rotateHandle())
  expect(grip.y, 'the rotate handle is not above the box').toBeLessThan(centre.y)
  await page().mouse.move(grip.x, grip.y)
  await page().keyboard.down('Shift')
  await page().mouse.down()
  await page().mouse.move(centre.x + 60, centre.y - 80, { steps: 5 })
  await page().mouse.move(centre.x + 150, centre.y + 3, { steps: 5 })
  await page().mouse.up()
  await page().keyboard.up('Shift')
  await expect(rotation).toHaveValue('90')
  // One drag is one step back.
  await page().keyboard.press('ControlOrMeta+z')
  await expect(rotation).toHaveValue('0')
  await page().keyboard.press('ControlOrMeta+Shift+z')
  await expect(rotation).toHaveValue('90')

  // Without Shift it follows the pointer: a little past the quarter turn stays a little past it.
  const grip2 = await centreOfBox(rotateHandle())
  await page().mouse.move(grip2.x, grip2.y)
  await page().mouse.down()
  await page().mouse.move(centre.x + 150, centre.y + 30, { steps: 8 })
  await page().mouse.up()
  const free = Number(await rotation.inputValue())
  expect(free).toBeGreaterThan(95)
  expect(free).toBeLessThan(110)
  expect(free % 15, 'a free turn snapped to 15° steps').not.toBe(0)
  await rig.type(rotation, '90')

  // A turned box resized from one side keeps its other side where it is on the screen.
  const far = page().locator('[data-editor-handle="w"]')
  const before = await centreOfBox(far)
  const near_ = await centreOfBox(page().locator('[data-editor-handle="e"]'))
  // At a quarter turn the box's right side is at the bottom on the screen.
  expect(near_.y).toBeGreaterThan(before.y)
  await page().mouse.move(near_.x, near_.y)
  await page().mouse.down()
  await page().mouse.move(near_.x, near_.y + 60, { steps: 6 })
  await page().mouse.up()
  const after = await centreOfBox(far)
  near(after.x, before.x, 2)
  near(after.y, before.y, 2)
  await rig.push()
  const turned = await rig.savedLayer<ShapeLayer>(TURN)
  expect(turned.rotation).toBe(90)
  expect(turned.rect.w, 'the pull did not widen the turned box').toBeGreaterThan(TURN_RECT.w + 40)
  expect(turned.rect.h).toBe(TURN_RECT.h)
  expect(angleOf((await rig.onOutput(TURN)).wrap.transform)).toBe(90)
})

/* ---------------------------------------------------- theme words */

const THEME = `${P}-theme`
const SAMPLE = `theme:${THEME}:text`

const seedTheme = (): Theme => {
  const now = Date.now()
  return {
    id: THEME,
    name: `${P} Theme`,
    system: false,
    active: true,
    background: { type: 'solid', value: '#202020' },
    textStyle: defaultTextStyle({ fontSize: 90 }),
    layers: [],
    sampleText: `${P} sample`,
    createdAt: now,
    updatedAt: now
  }
}

const savedTheme = async (): Promise<Theme> => {
  const t = (await rig.snapshot()).themes.find((x) => x.id === THEME)
  if (!t) throw new Error('the spec theme is not in the library')
  return t
}

async function openTheme(): Promise<void> {
  await rig.closeEditor()
  await rig.store('refreshLibrary')
  await rig.store('openThemeEditor', THEME)
  await expect(row(SAMPLE)).toBeVisible()
}

test('a theme keeps its words’ opacity, turn and entrance, and the slides that wear it get them', async () => {
  await invoke(page(), 'library:saveTheme', seedTheme())
  await openTheme()
  await row(SAMPLE).locator('button[class*="layerMain"]').click()
  await rig.tab('Layer')
  await rig.pane.getByLabel('Layer opacity').fill('50')
  await rig.type(rig.field('Rotation'), '10')
  await page().getByRole('button', { name: 'Animations', exact: true }).click()
  await page().locator('select[title="Entrance for Text"]').selectOption('rise')
  await page().getByRole('button', { name: 'Animations', exact: true }).click()
  await expect(unsaved()).toBeVisible()
  await saveNow(page())
  await expect(unsaved()).toHaveCount(0)
  expect(await savedTheme()).toMatchObject({ textOpacity: 0.5, textRotation: 10, textMotion: { in: [{ effect: 'rise' }] } })

  // Opened again, the words are as they were left.
  await openTheme()
  await row(SAMPLE).locator('button[class*="layerMain"]').click()
  await rig.tab('Layer')
  await expect(rig.field('Rotation')).toHaveValue('10')
  await expect(rig.pane.getByLabel('Layer opacity')).toHaveValue('50')
  expect(angleOf((await rig.onCanvas(SAMPLE)).wrap.transform)).toBe(10)
  await rig.closeEditor()

  // An item that wears it: its words take the opacity, the turn and the entrance.
  const item = `${P}-themed`
  await rig.putItem(item, `${P} Themed`, [slideOf(`${P}-themed-0`, [textLayer(`${P}-themed-t`, 'Themed words')])])
  await rig.store('applyTheme', item, THEME)
  await expect
    .poll(async () => {
      const words = (await rig.saved(item)).slides[0].layers.find((l) => l.kind === 'text') as TextLayer
      return { opacity: words.opacity, rotation: words.rotation, entrance: words.motion?.in?.[0]?.effect ?? words.entrance }
    })
    .toEqual({ opacity: 0.5, rotation: 10, entrance: 'rise' })

  // Back to upright and solid, no entrance: the theme leaves each slide its own again.
  await openTheme()
  await row(SAMPLE).locator('button[class*="layerMain"]').click()
  await rig.tab('Layer')
  await rig.pane.getByLabel('Layer opacity').fill('100')
  await rig.type(rig.field('Rotation'), '0')
  await page().getByRole('button', { name: 'Animations', exact: true }).click()
  await page().locator('select[title="Entrance for Text"]').selectOption('none')
  await page().getByRole('button', { name: 'Animations', exact: true }).click()
  await saveNow(page())
  await expect(unsaved()).toHaveCount(0)
  const plain = await savedTheme()
  expect(plain.textEntrance).toBeUndefined()
  expect(plain.textMotion).toBeUndefined()
  expect(plain).toMatchObject({ textOpacity: 1, textRotation: 0 })
  await rig.closeEditor()
})

/* ------------------------------------------------- text boxes by name */

const PTS = `${P}-pts`
const PTS_TEXT_RECT = { x: 100, y: 400, w: 1720, h: 500 }

test('a theme’s named text boxes: added, renamed, saved, and taken by slides’ boxes of that name or kind', async () => {
  const now = Date.now()
  await invoke(page(), 'library:saveTheme', {
    ...seedTheme(),
    id: PTS,
    name: `${P} Points`,
    textRect: PTS_TEXT_RECT,
    textStyle: defaultTextStyle({ fontSize: 70, color: '#ffffff' }),
    createdAt: now,
    updatedAt: now
  })
  await rig.closeEditor()
  await rig.store('refreshLibrary')
  await rig.store('openThemeEditor', PTS)
  const main = row(`theme:${PTS}:text`)
  await expect(main).toContainText('Text')
  const boxes = page().locator(`[data-editor-layer^="theme:${PTS}:slot:"]`)
  await expect(boxes).toHaveCount(0)

  // The Text box tool adds one of the theme's boxes: Title first.
  await page().locator('button[title="Text box"]').click()
  await expect(boxes).toHaveCount(1)
  await expect(boxes.first()).toContainText('Title')
  // Shown and unlocked always, as the main box is.
  await expect(boxes.first().getByRole('button', { name: 'Hide Title', exact: true })).toBeDisabled()
  await rig.tab('Layer')
  await expect(rig.pane.getByLabel('Styles slides’ text of this name')).toBeChecked()
  await rig.type(rig.field('Y'), '30')
  await rig.type(rig.field('Height'), '120')
  await rig.tab('Text')
  await rig.type(rig.field('Font size'), '44')

  // Renamed to the church's own name; a name another box has is refused.
  const rename = async (to: string): Promise<void> => {
    await boxes.first().locator('button[class*="layerMain"]').click({ button: 'right' })
    await menuItem('Rename').click()
    const dialog = page().getByRole('dialog', { name: 'Rename layer' })
    await dialog.getByLabel('Layer name').fill(to)
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  await rename('points-title')
  await expect(boxes.first()).toContainText('points-title')
  await rename('TEXT')
  await expect(page().getByText('This theme already has a text box called “Text”.')).toBeVisible()
  await expect(boxes.first()).toContainText('points-title')

  await saveNow(page())
  await expect(unsaved()).toHaveCount(0)
  const saved = await savedTheme2(PTS)
  expect(saved.textSlots).toHaveLength(1)
  expect(saved.textSlots![0]).toMatchObject({ name: 'points-title', rect: { y: 30, h: 120 } })
  expect(saved.textSlots![0].style.fontSize).toBe(44)
  expect(saved.layers.filter((l) => l.kind === 'text')).toHaveLength(0)

  // An item named the ProPresenter way, and one whose title box is named another way.
  const ITEM = `${P}-pts-item`
  const textBox = (id: string, name: string, text: string): TextLayer =>
    ({ ...textLayer(id, text, { fontSize: 20 }), name, rect: { x: 10, y: 10, w: 300, h: 100 } }) as TextLayer
  await rig.closeEditor()
  await rig.putItem(ITEM, `${P} Testimony`, [
    slideOf(`${P}-pts-0`, [textBox(`${P}-pt`, 'points-text', 'Grace'), textBox(`${P}-ph`, 'points-title', 'Testimony 1 of 5')]),
    slideOf(`${P}-pts-1`, [textBox(`${P}-t1`, 'Title 1', 'Point two'), textBox(`${P}-c1`, 'Content Placeholder 2', 'Mercy')])
  ])
  await rig.store('applyTheme', ITEM, PTS)
  await expect.poll(async () => (await rig.saved(ITEM)).themeId).toBe(PTS)
  const slides = (await rig.saved(ITEM)).slides
  const layerOf = (i: number, id: string): TextLayer => slides[i].layers.find((l) => l.id === id) as TextLayer
  // By name: the title takes the theme's title box, its size and its place; the words take Text.
  expect(layerOf(0, `${P}-ph`).style.fontSize).toBe(44)
  expect(layerOf(0, `${P}-ph`).rect).toMatchObject({ y: 30, h: 120 })
  expect(layerOf(0, `${P}-pt`).style.fontSize).toBe(70)
  expect(layerOf(0, `${P}-pt`).rect).toEqual(PTS_TEXT_RECT)
  // By kind: "Title 1" is a title, "Content Placeholder 2" the words.
  expect(layerOf(1, `${P}-t1`).style.fontSize).toBe(44)
  expect(layerOf(1, `${P}-c1`).rect).toEqual(PTS_TEXT_RECT)
  // Their own words stay.
  expect(layerOf(0, `${P}-ph`).text).toBe('Testimony 1 of 5')

  // Unticked, the box is words shown on every slide; ticked again, one of the theme's boxes.
  await rig.store('openThemeEditor', PTS)
  await boxes.first().locator('button[class*="layerMain"]').click()
  await rig.tab('Layer')
  const asBox = rig.pane.getByLabel('Styles slides’ text of this name')
  await asBox.uncheck()
  await expect(boxes).toHaveCount(0)
  await saveNow(page())
  await expect(unsaved()).toHaveCount(0)
  const fixed = await savedTheme2(PTS)
  expect(fixed.textSlots).toBeUndefined()
  expect(fixed.layers.filter((l) => l.kind === 'text').map((l) => l.name)).toEqual(['points-title'])
  await rig.pane.getByLabel('Styles slides’ text of this name').check()
  await expect(boxes).toHaveCount(1)
  await saveNow(page())
  await expect(unsaved()).toHaveCount(0)
  expect((await savedTheme2(PTS)).textSlots?.map((s) => s.name)).toEqual(['points-title'])
  await rig.closeEditor()
})

const savedTheme2 = async (id: string): Promise<Theme> => {
  const t = (await rig.snapshot()).themes.find((x) => x.id === id)
  if (!t) throw new Error(`theme ${id} is not in the library`)
  return t
}

/* ------------------------------------------------- recovered changes */

const DRAFT_ITEM = `${P}-draft`
const DRAFT_NAME = `${P} Draft`
const DRAFT_BOX = `${P}-draft-box`
const OTHER_ITEM = `${P}-draft2`
const OTHER_NAME = `${P} Draft two`

const drafts = (): Promise<EditorDraftRecord[]> => invoke<EditorDraftRecord[]>(page(), 'editor:drafts')
const recovery = (): Locator => page().getByRole('dialog', { name: 'Recovered changes' })

/** The box on the item's slide turned in the editor with the library refusing the save, so the edit is kept on disk. The library refuses on until the app ends. */
async function editWithoutSaving(itemId: string, deg: number): Promise<void> {
  await refuseSaves(rig.h, true)
  await rig.openEditor(itemId)
  await rig.select(itemId === DRAFT_ITEM ? DRAFT_BOX : `${itemId}-box`)
  await rig.tab('Layer')
  await rig.type(rig.field('Rotation'), String(deg))
  await expect(unsaved()).toBeVisible()
  await expect
    .poll(async () => {
      const kept = (await drafts()).find((d) => d.key === `item:${itemId}`)
      const doc = kept?.doc as { slides?: Array<{ layers: Layer[] }> } | undefined
      return doc?.slides?.[0]?.layers.find((l) => l.kind === 'shape')?.rotation ?? null
    }, { message: 'the unsaved edit was not kept on disk' })
    .toBe(deg)
}

/** The app killed outright, as a crash or a power cut would end it, and started again on the same profile. */
async function killAndRestart(): Promise<Harness> {
  const old = rig.h
  /*
   * The app's own main process, by its id: on Windows the process Playwright
   * hands out is the cmd.exe it started Electron through, and killing that
   * leaves the app running (a start then finds it and quits, as a second
   * copy does).
   */
  const pid = await old.app.evaluate(() => process.pid)
  process.kill(pid, 'SIGKILL')
  const alive = (): boolean => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  await expect.poll(alive, { timeout: 15_000, message: 'the app outlived its kill' }).toBe(false)
  /*
   * Its renderer and GPU processes take a moment to follow it, and a start
   * while they are still there can find the profile taken. Measured: gone
   * within a second.
   */
  for (let attempt = 1; ; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    try {
      rig.h = await launch({ userData: old.userData })
      return rig.h
    } catch (err) {
      if (attempt >= 5) throw err
    }
  }
}

const savedTurn = async (itemId: string): Promise<number> =>
  ((await rig.saved(itemId)).slides[0].layers.find((l) => l.kind === 'shape') as ShapeLayer).rotation

test('edits the library would not take survive the app being killed, and Open in the next start restores and saves them', async () => {
  test.setTimeout(240_000)
  await rig.putItem(DRAFT_ITEM, DRAFT_NAME, [slideOf(`${P}-draft-0`, [shapeLayer(DRAFT_BOX, 'rectangle', { x: 700, y: 400, w: 300, h: 200 })])])
  await editWithoutSaving(DRAFT_ITEM, 45)
  const kept = (await drafts()).find((d) => d.key === `item:${DRAFT_ITEM}`)
  expect(kept).toMatchObject({ kind: 'item', id: DRAFT_ITEM, name: DRAFT_NAME })

  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  const entry = recovery().locator(`[data-draft="item:${DRAFT_ITEM}"]`)
  await expect(entry).toContainText(DRAFT_NAME)
  await expect(entry).toContainText('Presentation')
  expect(await savedTurn(DRAFT_ITEM), 'the library took the unsaved edit').toBe(0)

  // Open: the editor, with the edit back.
  await recovery().getByRole('button', { name: `Open ${DRAFT_NAME}`, exact: true }).click()
  await expect(recovery()).toHaveCount(0)
  await page().waitForSelector('text=Slide editor', { timeout: 10_000 })
  rig.itemId = DRAFT_ITEM
  rig.slideIndex = 0
  await expect(page().locator('[data-editor-recover]'), 'what was chosen in the window was offered again').toHaveCount(0)
  await rig.select(DRAFT_BOX)
  await rig.tab('Layer')
  await expect(rig.field('Rotation')).toHaveValue('45')

  // Saved by itself, it is the library's, and nothing is kept any more.
  await expect.poll(() => savedTurn(DRAFT_ITEM), 'what was restored was not saved').toBe(45)
  await expect.poll(async () => (await drafts()).length).toBe(0)
  await rig.closeEditor()
})

test('Later leaves them for the editor to offer; Restore takes them back, Discard and close lets them go', async () => {
  test.setTimeout(240_000)
  await editWithoutSaving(DRAFT_ITEM, 60)
  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  await recovery().getByRole('button', { name: 'Later', exact: true }).click()
  await expect(recovery()).toHaveCount(0)
  expect(await drafts()).toHaveLength(1)

  // The editor, opened on it later, offers them under its header.
  await rig.openEditor(DRAFT_ITEM)
  const bar = page().locator('[data-editor-recover]')
  await expect(bar).toContainText('Unsaved changes from')
  await expect(unsaved(), 'the offer is not yet an edit').toHaveCount(0)
  await bar.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(bar).toHaveCount(0)
  await rig.select(DRAFT_BOX)
  await rig.tab('Layer')
  await expect(rig.field('Rotation')).toHaveValue('60')
  await expect.poll(() => savedTurn(DRAFT_ITEM), 'what was restored was not saved').toBe(60)
  await expect.poll(async () => (await drafts()).length).toBe(0)

  // Closed with Discard over an edit the library will not take: it goes, from the window and from the disk.
  await editWithoutSaving(DRAFT_ITEM, 70)
  await page().getByRole('button', { name: 'Done', exact: true }).click()
  await page().getByRole('button', { name: 'Discard and close', exact: true }).click()
  await expect(page().locator('text=Slide editor')).toHaveCount(0)
  await expect.poll(async () => (await drafts()).length).toBe(0)
  expect(await savedTurn(DRAFT_ITEM)).toBe(60)

  // The editor's own Discard lets an offer go without taking it.
  await editWithoutSaving(DRAFT_ITEM, 75)
  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  await recovery().getByRole('button', { name: 'Later', exact: true }).click()
  await rig.openEditor(DRAFT_ITEM)
  await page().locator('[data-editor-recover]').getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page().locator('[data-editor-recover]')).toHaveCount(0)
  await expect(unsaved()).toHaveCount(0)
  await expect.poll(async () => (await drafts()).length).toBe(0)
  await rig.select(DRAFT_BOX)
  await rig.tab('Layer')
  await expect(rig.field('Rotation')).toHaveValue('60')
  await rig.closeEditor()
})

test('Discard and Discard all in the window; a draft whose item is gone is let go unasked', async () => {
  test.setTimeout(240_000)
  await rig.putItem(OTHER_ITEM, OTHER_NAME, [slideOf(`${P}-draft2-0`, [shapeLayer(`${OTHER_ITEM}-box`, 'rectangle', { x: 100, y: 100, w: 300, h: 200 })])])
  await editWithoutSaving(DRAFT_ITEM, 20)
  await rig.closeEditor()
  await editWithoutSaving(OTHER_ITEM, 30)
  // One for an item that is no longer in the library.
  await invoke(page(), 'editor:keepDraft', { key: 'item:e138-gone', kind: 'item', id: 'e138-gone', name: 'Gone', doc: { name: 'Gone', slides: [] }, at: Date.now() })
  expect(await drafts()).toHaveLength(3)

  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  const entries = (): Locator => recovery().locator('[data-draft]')
  await expect(entries()).toHaveCount(2)
  await expect(recovery()).not.toContainText('Gone')
  await expect.poll(async () => (await drafts()).map((d) => d.key).sort()).toEqual([`item:${DRAFT_ITEM}`, `item:${OTHER_ITEM}`])

  // Discard on one: it goes, and the other stays offered.
  await recovery().getByRole('button', { name: `Discard ${OTHER_NAME}`, exact: true }).click()
  await expect(entries()).toHaveCount(1)
  expect((await drafts()).map((d) => d.key)).toEqual([`item:${DRAFT_ITEM}`])
  await recovery().getByRole('button', { name: 'Later', exact: true }).click()

  // Two kept: Discard all lets both go.
  await editWithoutSaving(OTHER_ITEM, 35)
  await rig.closeEditor()
  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  await expect(entries()).toHaveCount(2)
  await recovery().getByRole('button', { name: 'Discard all', exact: true }).click()
  await expect(recovery()).toHaveCount(0)
  await expect.poll(async () => (await drafts()).length).toBe(0)
  expect(await savedTurn(DRAFT_ITEM)).toBe(60)
  expect(await savedTurn(OTHER_ITEM)).toBe(0)

  // A start with nothing kept opens no window.
  await killAndRestart()
  await page().waitForTimeout(1500) // an absence has to be waited for
  await expect(recovery()).toHaveCount(0)
  // Opened on purpose, it says there is nothing.
  await rig.store('setOverlay', { draftRecoveryOpen: true })
  await expect(recovery()).toContainText('No unsaved changes were kept.')
  await recovery().getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(recovery()).toHaveCount(0)
})

test('Done leaves nothing to recover, and what is left for later is not asked about at every start', async () => {
  test.setTimeout(240_000)
  // Kept on disk while the library refuses it, then saved by the Done that takes the editor away in the same step.
  await editWithoutSaving(DRAFT_ITEM, 50)
  await refuseSaves(rig.h, false)
  await page().getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page().locator('text=Slide editor')).toHaveCount(0)
  expect(await savedTurn(DRAFT_ITEM)).toBe(50)
  await expect.poll(async () => (await drafts()).length, { message: 'a saved edit was still kept to be recovered' }).toBe(0)

  // One left by a version that kept it: just what is saved, its fields in another order.
  const turned = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(turned) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, turned(x)])) : v
  const { slides, name } = await rig.saved(DRAFT_ITEM)
  await invoke(page(), 'editor:keepDraft', {
    key: `item:${DRAFT_ITEM}`,
    kind: 'item',
    id: DRAFT_ITEM,
    name: DRAFT_NAME,
    doc: turned({ slides, name, artist: '', copyright: '', ccli: '' }),
    at: Date.now()
  })
  // And one with a change in it.
  await editWithoutSaving(OTHER_ITEM, 25)
  await killAndRestart()
  await expect(recovery()).toBeVisible({ timeout: 15_000 })
  await expect(recovery().locator('[data-draft]'), 'what was already saved was offered back').toHaveCount(1)
  await expect(recovery().locator(`[data-draft="item:${OTHER_ITEM}"]`)).toBeVisible()
  await expect.poll(async () => (await drafts()).map((d) => d.key)).toEqual([`item:${OTHER_ITEM}`])

  // Later: kept, offered by its editor, and no start asks again.
  await recovery().getByRole('button', { name: 'Later', exact: true }).click()
  await expect.poll(async () => (await drafts())[0]?.later).toBe(true)
  await killAndRestart()
  await page().waitForTimeout(1500) // an absence has to be waited for
  await expect(recovery(), 'a start asked again about what was left for later').toHaveCount(0)
  await rig.openEditor(OTHER_ITEM)
  const bar = page().locator('[data-editor-recover]')
  await expect(bar).toContainText('Unsaved changes from')
  await bar.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect.poll(async () => (await drafts()).length).toBe(0)
  await rig.closeEditor()
})

test('an edit the library has leaves nothing to recover when the app is killed', async () => {
  test.setTimeout(120_000)
  await rig.openEditor(DRAFT_ITEM)
  await rig.select(DRAFT_BOX)
  await rig.tab('Layer')
  await rig.type(rig.field('Rotation'), '80')
  await expect.poll(() => savedTurn(DRAFT_ITEM), 'the edit was not saved by itself').toBe(80)
  expect(await drafts(), 'an edit that was saved was kept to be recovered').toEqual([])
  // The library writes to the disk a moment after it has an edit, and only what is written outlives a kill.
  const written = (): string =>
    ['items.json', 'items.journal']
      .map((name) => join(rig.h.userData, 'library', name))
      .map((file) => (existsSync(file) ? readFileSync(file, 'utf8') : ''))
      .join('\n')
  await expect.poll(() => /"rotation":\s*80\b/.test(written()), 'the edit never reached the disk').toBe(true)
  await killAndRestart()
  await page().waitForTimeout(1500) // an absence has to be waited for
  await expect(recovery()).toHaveCount(0)
  expect(await savedTurn(DRAFT_ITEM)).toBe(80)
})

/* ----------------------------------------------------------- slide names */

const NAMED = `${P}-named`

test('a slide is renamed from its menu or a double-click in the editor, and from the grid', async () => {
  // Slides with no name of their own: the list calls them by number.
  const unnamed = (id: string, words: string) => ({ ...slideOf(id, [textLayer(`${id}-t`, words)]), title: undefined })
  await rig.putItem(NAMED, `${P} Named`, [unnamed(`${NAMED}-0`, 'One'), unnamed(`${NAMED}-1`, 'Two')])
  await rig.openEditor(NAMED)
  const names = page().locator('[data-editor-slide] [data-slide-name]')
  await expect(names.nth(1)).toHaveText('Slide 2')

  // The slide's menu.
  await page().locator('[data-editor-slide]').nth(1).click({ button: 'right' })
  await menuItem('Rename…').click()
  const field = page().getByRole('dialog').getByRole('textbox')
  await expect(field).toHaveAttribute('placeholder', 'Slide 2')
  await field.fill('Social presence')
  await page().getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(names.nth(1)).toHaveText('Social presence')

  // A double-click on the name; cleared, it is the slide's number again.
  await names.nth(0).dblclick()
  await expect(field).toBeVisible()
  await field.fill('Welcome')
  await field.press('Enter')
  await expect(names.nth(0)).toHaveText('Welcome')
  await names.nth(1).dblclick()
  await expect(field).toHaveValue('Social presence')
  await field.fill('')
  await page().getByRole('dialog').getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(names.nth(1)).toHaveText('Slide 2')

  await rig.save()
  expect((await rig.savedSlide(0, NAMED)).title).toBe('Welcome')
  expect((await rig.savedSlide(1, NAMED)).title).toBeUndefined()
  await rig.closeEditor()

  // On the Presentation grid, the slide's own menu.
  await rig.store('setScreen', 'service')
  await rig.store('setActiveItem', NAMED)
  const card = page().locator('[data-tour="slides"] [data-slide-index="1"]').first()
  await card.click({ button: 'right' })
  await menuItem('Rename…').click()
  await field.fill('Social presence')
  await field.press('Enter')
  await expect.poll(async () => (await rig.savedSlide(1, NAMED)).title).toBe('Social presence')
})

test('a window that crashes mid-edit comes back offering the edit', async () => {
  test.setTimeout(180_000)
  await editWithoutSaving(DRAFT_ITEM, 15)
  await rig.h.app.evaluate(
    ({ BrowserWindow }) =>
      new Promise<void>((resolve) => {
        const win = BrowserWindow.getAllWindows().find((w) => /index\.html|localhost/.test(w.webContents.getURL()) && !w.webContents.getURL().includes('output='))!
        win.webContents.once('render-process-gone', () => resolve())
        process.kill(win.webContents.getOSProcessId(), 'SIGKILL')
      })
  )
  // The window is loaded again by main; its fresh page offers what was kept.
  await expect
    .poll(
      () =>
        rig.h.app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows().find((w) => /index\.html|localhost/.test(w.webContents.getURL()) && !w.webContents.getURL().includes('output='))
          if (!win || win.webContents.isCrashed()) return null
          return win.webContents
            .executeJavaScript(
              'window.__STORE__ ? JSON.stringify({ open: window.__STORE__.getState().draftRecoveryOpen, rows: document.querySelectorAll("[data-draft]").length }) : null'
            )
            .catch(() => null)
        }),
      { timeout: 30_000, message: 'the crashed window did not come back offering the edit' }
    )
    .toBe(JSON.stringify({ open: true, rows: 1 }))
  // Left as it is found: nothing kept for the next test's start.
  await rig.h.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => /index\.html|localhost/.test(w.webContents.getURL()) && !w.webContents.getURL().includes('output='))
    return win?.webContents.executeJavaScript('window.autosermon["editor:drafts"]().then((all) => Promise.all(all.map((d) => window.autosermon["editor:dropDraft"](d.key))))')
  })
})
