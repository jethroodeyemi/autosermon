/**
 * The stage layout editor's controls that 103 and 117 leave out: the canvas's
 * own menu, an object's menu, several objects dragged as one, every resize
 * handle, Lock ratio on a handle, the centre guide, and the Shape and Text
 * tabs' remaining fields — each driven like an operator and read back where
 * it paints: the canvas, the saved layout and a real stage window.
 *
 * Plus a slide's timer layer, which now fits its box the way a text box does.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import { TEXT_LOOKS } from '../../src/shared/text-looks'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Output, ProgramState, Slide, StageLayout, TextStyle } from '../../src/shared/types'

let h: Harness
let STAGE: Output
let AUDIENCE: Output
const switchedOff: string[] = []

const P = '134'
const LAYOUT = `${P}-layout`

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

const object = (id: string, kind: string, x: number, y: number, w: number, h: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  kind,
  rect: { x, y, w, h },
  style: {},
  visible: true,
  ...extra
})

const fixture = (): Record<string, unknown> => ({
  id: LAYOUT,
  name: `${P} Layout`,
  background: '#000000',
  objects: [
    object('a', 'text', 100, 100, 300, 150, { text: 'Alpha' }),
    object('b', 'text', 600, 100, 300, 150, { text: 'Beta' }),
    object('ck', 'clock', 100, 400, 400, 150),
    object('tm', 'timer', 600, 400, 500, 200),
    object('ms', 'message', 1200, 400, 600, 200),
    object('o1', 'output', 1200, 100, 400, 225, { outputId: AUDIENCE ? AUDIENCE.id : null })
  ],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

const savedLayout = async (): Promise<StageLayout | undefined> =>
  (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot')).stageLayouts.find((l) => l.id === LAYOUT)
const savedObject = async (id: string): Promise<StageLayout['objects'][number] | undefined> =>
  (await savedLayout())?.objects.find((o) => o.id === id)

const editor = (): Locator => h.page.locator('[data-stage-editor]')
const canvas = (): Locator => editor().locator('[data-stage-canvas]')
const inspector = (): Locator => editor().locator('[data-stage-inspector]')
const row = (id: string): Locator => editor().locator(`[data-stage-object-row-id="${id}"] button[title]`).last()
const rowsOf = (kind: string): Locator => editor().locator(`[data-stage-object-row="${kind}"]`)
const region = (name: string): Locator => canvas().locator(`[aria-label="${name} region"]`).first()
const lastMenu = (): Locator => h.page.getByRole('menu').last()
const canvasOrder = (): Promise<string[]> =>
  canvas().locator('[data-stage-object-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-stage-object-id') ?? ''))
const stageObject = async (id: string): Promise<Locator> => (await awaitWindow(STAGE.id)).locator(`[data-stage-object-id="${id}"]`)

/** The selected object's box as the caption under the canvas reads it. */
async function box(): Promise<{ x: number; y: number; w: number; h: number }> {
  const m = /x (-?[\d.]+) y (-?[\d.]+) w ([\d.]+) h ([\d.]+)/.exec((await editor().locator('[data-stage-rect]').innerText()) ?? '')
  if (!m) throw new Error('no object is selected')
  return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }
}

/** Canvas units to screen pixels. */
async function perUnit(): Promise<number> {
  const b = await canvas().boundingBox()
  if (!b) throw new Error('no canvas')
  return b.width / 1920
}

/** Drags from a locator's centre by canvas units. */
async function drag(from: Locator, dx: number, dy: number, hold?: () => Promise<void>): Promise<void> {
  const per = await perUnit()
  // Boxes ease into place after a change; press where it has come to rest.
  let b = await from.boundingBox()
  for (let i = 0; i < 40; i++) {
    await h.page.waitForTimeout(50)
    const next = await from.boundingBox()
    if (b && next && Math.abs(next.x - b.x) < 0.5 && Math.abs(next.y - b.y) < 0.5) break
    b = next
  }
  if (!b) throw new Error('nothing to drag')
  const x = b.x + b.width / 2
  const y = b.y + b.height / 2
  await h.page.mouse.move(x, y)
  await h.page.mouse.down()
  await h.page.mouse.move(x + dx * per, y + dy * per, { steps: 10 })
  if (hold) await hold()
  await h.page.mouse.up()
}

/** A fresh copy of the fixture, opened in the editor, nothing selected. */
async function reset(): Promise<void> {
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { closeStageEditor: () => void } } }).__STORE__
    S.getState().closeStageEditor()
  })
  const fresh = fixture()
  await invoke(h.page, 'library:saveStageLayout', fresh)
  // The editor opens on the store's copy: wait for the saved one to reach it.
  await h.page.waitForFunction(
    ([id, at]) => {
      const S = (window as unknown as { __STORE__: { getState: () => { stageLayouts: Array<{ id: string; updatedAt: number; objects: unknown[] }> } } }).__STORE__
      const l = S.getState().stageLayouts.find((x) => x.id === id)
      return !!l && l.updatedAt >= at && l.objects.length === 6
    },
    [LAYOUT, fresh.updatedAt as number] as const
  )
  await h.page.evaluate((id) => {
    const S = (window as unknown as { __STORE__: { getState: () => { openStageEditor: (id: string, out: string | null) => void } } }).__STORE__
    S.getState().openStageEditor(id, null)
  }, LAYOUT)
  await expect(editor().locator(`[data-stage-layout="${LAYOUT}"]`)).toHaveAttribute('aria-pressed', 'true')
}

const save = async (): Promise<void> => {
  await h.page.keyboard.press('ControlOrMeta+s')
  await expect(editor().getByText('Unsaved', { exact: true })).toHaveCount(0)
}

async function setHex(field: Locator, hex: string): Promise<void> {
  await field.click()
  await field.press('ControlOrMeta+A')
  await field.pressSequentially(hex, { delay: 15 })
  await field.press('Tab')
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch({ userData: mkdtempSync(join(tmpdir(), 'autosermon-e2e-134-')) })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (o.windowed || !o.enabled) continue
    await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    switchedOff.push(o.id)
  }
  STAGE = await invoke<Output>(h.page, 'program:addOutput', `${P} Stage`, null, { windowed: true })
  AUDIENCE = await invoke<Output>(h.page, 'program:addOutput', `${P} Audience`, null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage' })
  await invoke(h.page, 'library:saveStageLayout', fixture())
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
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    await invoke(h.page, 'program:setStageLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    await invoke(h.page, 'library:deleteStageLayout', LAYOUT).catch(() => undefined)
    await invoke(h.page, 'library:deleteItem', `${P}-item`).catch(() => undefined)
  }
  await h?.close()
})

/* ------------------------------------------------------------- the canvas */

test('the canvas menu: Paste waits for a copy, Select all picks every object, and every add entry adds its kind', async () => {
  await reset()
  await canvas().click({ button: 'right', position: { x: 20, y: 20 } })
  await expect(lastMenu().getByRole('menuitem', { name: /^Paste/ })).toBeDisabled()
  await lastMenu().getByRole('menuitem', { name: /^Select all/ }).click()
  await expect(editor().locator('[data-stage-rect]')).toContainText('6 selected')

  const entries: Array<[string[], string]> = [
    [['Current slide', 'Text'], 'current-text'],
    [['Current slide', 'Picture'], 'current-slide'],
    [['Current slide', 'Notes'], 'notes'],
    [['Next slide', 'Text'], 'next-text'],
    [['Next slide', 'Picture'], 'next-slide'],
    [['Clock'], 'clock'],
    [['Timer'], 'timer'],
    [['Stage message'], 'message'],
    [['Item'], 'item'],
    [['Group'], 'group'],
    [['Text'], 'text'],
    [['Output'], 'output']
  ]
  for (const [path, kind] of entries) {
    const before = await rowsOf(kind).count()
    await canvas().click({ button: 'right', position: { x: 20, y: 20 } })
    for (const label of path) await lastMenu().getByRole('menuitem', { name: new RegExp(`^${label}`) }).first().click()
    await expect(rowsOf(kind), `${path.join(' › ')} never added a ${kind}`).toHaveCount(before + 1)
  }
})

test('an object’s menu: Copy then Paste, Duplicate, Cut, Hide and Show, the four restacks, and Delete', async () => {
  await reset()
  const menuOn = async (name: string, item: RegExp): Promise<void> => {
    await region(name).click({ button: 'right' })
    await lastMenu().getByRole('menuitem', { name: item }).click()
  }
  const texts = rowsOf('text')
  await expect(texts).toHaveCount(2)

  await menuOn('Alpha', /^Copy/)
  await canvas().click({ button: 'right', position: { x: 20, y: 20 } })
  await lastMenu().getByRole('menuitem', { name: /^Paste/ }).click()
  await expect(texts).toHaveCount(3)

  await menuOn('Beta', /^Duplicate/)
  await expect(texts).toHaveCount(4)

  await reset()
  await menuOn('Beta', /^Cut/)
  await expect(texts).toHaveCount(1)
  await canvas().click({ button: 'right', position: { x: 20, y: 20 } })
  await lastMenu().getByRole('menuitem', { name: /^Paste/ }).click()
  await expect(texts).toHaveCount(2)

  // Hide takes it off the real stage; Show brings it back.
  await reset()
  await menuOn('Alpha', /^Hide$/)
  await save()
  expect((await savedObject('a'))?.visible).toBe(false)
  await expect(await stageObject('a')).toHaveCount(0)
  await menuOn('Alpha', /^Show$/)
  await save()
  expect((await savedObject('a'))?.visible).toBe(true)
  await expect(await stageObject('a')).toHaveCount(1)

  // Restacking: the fixture is a, b, ck, tm, ms, o1, back to front.
  await menuOn('Alpha', /^Bring to front/)
  expect((await canvasOrder()).at(-1)).toBe('a')
  await menuOn('Alpha', /^Send backward/)
  expect((await canvasOrder()).at(-2)).toBe('a')
  await menuOn('Alpha', /^Send to back/)
  expect((await canvasOrder())[0]).toBe('a')
  await menuOn('Alpha', /^Bring forward/)
  expect((await canvasOrder())[1]).toBe('a')

  await menuOn('Beta', /^Delete/)
  await expect(texts).toHaveCount(1)
  await save()
  expect((await savedLayout())?.objects.some((o) => o.id === 'b')).toBe(false)
})

test('two objects picked with Ctrl drag together, by the same amount', async () => {
  await reset()
  await region('Alpha').click()
  await region('Beta').click({ modifiers: ['ControlOrMeta'] })
  await expect(editor().locator('[data-stage-rect]')).toContainText('2 selected')
  // Alt: freely, so the other boxes' edges do not pull them and the distance is the pointer's.
  await h.page.keyboard.down('Alt')
  await drag(region('Alpha'), 96, 48)
  await h.page.keyboard.up('Alt')
  await save()
  const [a, b] = [await savedObject('a'), await savedObject('b')]
  expect(a!.rect.x - 100).toBeGreaterThanOrEqual(93)
  expect(a!.rect.x - 100).toBeLessThanOrEqual(99)
  expect(b!.rect.x - a!.rect.x, 'they moved apart').toBe(500)
  expect(b!.rect.y - a!.rect.y, 'they moved apart').toBe(0)
})

test('each of the eight handles resizes from its own edge or corner', async () => {
  await reset()
  await row('a').click()
  const near = (got: number, want: number): void => {
    expect(Math.abs(got - want), `expected about ${want}, got ${got}`).toBeLessThanOrEqual(3)
  }
  const cases: Array<[string, number, number, { x: number; y: number; w: number; h: number }]> = [
    ['Resize right', 48, 0, { x: 100, y: 100, w: 348, h: 150 }],
    ['Resize bottom', 0, 48, { x: 100, y: 100, w: 300, h: 198 }],
    ['Resize bottom-right', 48, 48, { x: 100, y: 100, w: 348, h: 198 }],
    ['Resize left', 48, 0, { x: 148, y: 100, w: 252, h: 150 }],
    ['Resize top', 0, 48, { x: 100, y: 148, w: 300, h: 102 }],
    ['Resize top-left', 48, 48, { x: 148, y: 148, w: 252, h: 102 }],
    ['Resize top-right', 48, 48, { x: 100, y: 148, w: 348, h: 102 }],
    ['Resize bottom-left', 48, 48, { x: 148, y: 100, w: 252, h: 198 }]
  ]
  for (const [handle, dx, dy, want] of cases) {
    await drag(editor().getByRole('button', { name: handle, exact: true }), dx, dy)
    const got = await box()
    near(got.x, want.x)
    near(got.y, want.y)
    near(got.w, want.w)
    near(got.h, want.h)
    await editor().getByRole('button', { name: 'Undo' }).click()
    expect(await box(), `Undo after ${handle}`).toEqual({ x: 100, y: 100, w: 300, h: 150 })
  }
})

test('Lock ratio holds width to height while a handle is dragged', async () => {
  await reset()
  await row('a').click()
  await inspector().getByLabel('Lock ratio', { exact: true }).check()

  await drag(editor().getByRole('button', { name: 'Resize right', exact: true }), 96, 0)
  let got = await box()
  expect(got.w).toBeGreaterThan(380)
  expect(Math.abs(got.w / got.h - 2), `w ${got.w} h ${got.h} is not 2:1`).toBeLessThan(0.05)

  await drag(editor().getByRole('button', { name: 'Resize bottom', exact: true }), 0, 48)
  got = await box()
  expect(Math.abs(got.w / got.h - 2), `w ${got.w} h ${got.h} is not 2:1`).toBeLessThan(0.05)

  await drag(editor().getByRole('button', { name: 'Resize top-left', exact: true }), -40, -10)
  got = await box()
  expect(Math.abs(got.w / got.h - 2), `w ${got.w} h ${got.h} is not 2:1`).toBeLessThan(0.05)

  // Unlocked, a handle changes one side alone again.
  await inspector().getByLabel('Lock ratio', { exact: true }).uncheck()
  const before = await box()
  // Alt: the edge goes where it is dragged, not onto another box's edge on the way.
  await h.page.keyboard.down('Alt')
  await drag(editor().getByRole('button', { name: 'Resize right', exact: true }), 60, 0)
  await h.page.keyboard.up('Alt')
  const after = await box()
  expect(after.h).toBe(before.h)
  expect(after.w).toBeGreaterThan(before.w + 50)
})

test('a box dragged near the middle shows the centre guide and lands on it', async () => {
  await reset()
  await row('a').click()
  // Alpha's centre is at 250; 706 more is 4 short of the canvas centre, inside the snap.
  await drag(region('Alpha'), 706, 0, async () => {
    await expect(canvas().locator('[data-snap-guide="v"]')).toHaveCount(1)
  })
  await expect(canvas().locator('[data-snap-guide]')).toHaveCount(0)
  expect((await box()).x).toBe(810)
})

// Boxes were lined up with the middle of the screen and nothing else (user, Nov 2026).
test('a box lines up with another box’s edge, with a line where they meet', async () => {
  await reset()
  await row('a').click()
  // Alpha's right edge to 3 short of the clock's (500), below it.
  await drag(region('Alpha'), 97, 0, async () => {
    await expect(canvas().locator('[data-snap-line="v"]')).toHaveCount(1)
  })
  await expect(canvas().locator('[data-snap-line]')).toHaveCount(0)
  expect((await box()).x).toBe(200)
})

test('a box swept over on the bare canvas picks the objects it touches', async () => {
  await reset()
  const at = async (x: number, y: number) => {
    const b = (await canvas().boundingBox())!
    return { x: b.x + (x / 1920) * b.width, y: b.y + (y / 1080) * b.height }
  }
  // From bare canvas left of Alpha, over its lower part and the top of the clock.
  const from = await at(50, 200)
  const to = await at(450, 450)
  await h.page.mouse.move(from.x, from.y)
  await h.page.mouse.down()
  await h.page.mouse.move(to.x, to.y, { steps: 8 })
  await expect(canvas().locator('[data-stage-sweep]')).toHaveCount(1)
  await h.page.mouse.up()
  await expect(editor().locator('[data-stage-rect]')).toContainText('2 selected')
})

/* ------------------------------------------------------------- shape tab */

test('Shape: Show on screen takes the object off the real stage and puts it back', async () => {
  await reset()
  await row('a').click()
  await inspector().getByLabel('Show on screen', { exact: true }).uncheck()
  await save()
  await expect(await stageObject('a')).toHaveCount(0)
  await inspector().getByLabel('Show on screen', { exact: true }).check()
  await save()
  await expect(await stageObject('a')).toHaveCount(1)
})

test('Shape: the six Align buttons put the object against each edge and centre of the screen', async () => {
  await reset()
  await row('a').click()
  const align = async (name: string): Promise<{ x: number; y: number }> => {
    await inspector().getByRole('button', { name, exact: true }).click()
    const b = await box()
    return { x: b.x, y: b.y }
  }
  expect((await align('Align right')).x).toBe(1620)
  expect((await align('Align left')).x).toBe(0)
  expect((await align('Align center')).x).toBe(810)
  expect((await align('Align bottom')).y).toBe(930)
  expect((await align('Align top')).y).toBe(0)
  expect((await align('Align middle')).y).toBe(465)
  await save()
  expect((await savedObject('a'))?.rect).toMatchObject({ x: 810, y: 465 })
})

test('Shape: Front, Forward, Backward and Back restack by click', async () => {
  await reset()
  await row('ck').click()
  const press = (name: string): Promise<void> => inspector().getByRole('button', { name, exact: true }).click()
  await press('Front')
  expect((await canvasOrder()).at(-1)).toBe('ck')
  await press('Backward')
  expect((await canvasOrder()).at(-2)).toBe('ck')
  await press('Back')
  expect((await canvasOrder())[0]).toBe('ck')
  await press('Forward')
  expect((await canvasOrder())[1]).toBe('ck')
  await save()
  expect((await savedLayout())?.objects.map((o) => o.id)[1]).toBe('ck')
})

test('Shape: a condition shows an object on the real stage only while it holds; + Condition and Remove change the list', async () => {
  await reset()
  await invoke(h.page, 'program:stageMessage', null)
  await row('b').click()
  const panel = inspector()
  await panel.getByLabel('Shown', { exact: true }).selectOption('all')
  const conditions = panel.locator('[data-stage-condition]')
  await expect(conditions).toHaveCount(1)
  await conditions.first().getByLabel('Condition source').selectOption('message')
  await expect(conditions.first().getByLabel('Condition', { exact: true })).toHaveValue('has-text')
  await save()
  expect((await savedObject('b'))?.showWhen).toEqual({ match: 'all', conditions: [{ source: 'message', test: 'has-text' }] })

  await expect(await stageObject('b'), 'shown with no stage message').toHaveCount(0)
  await invoke(h.page, 'program:stageMessage', `${P} on stage`)
  await expect(await stageObject('b')).toHaveCount(1)

  await conditions.first().getByLabel('Condition', { exact: true }).selectOption('no-text')
  await save()
  await expect(await stageObject('b'), 'shown while the message is up').toHaveCount(0)
  await invoke(h.page, 'program:stageMessage', null)
  await expect(await stageObject('b')).toHaveCount(1)

  await panel.getByRole('button', { name: '+ Condition' }).click()
  await expect(conditions).toHaveCount(2)
  await conditions.nth(1).getByRole('button', { name: 'Remove condition' }).click()
  await expect(conditions).toHaveCount(1)

  await panel.getByLabel('Shown', { exact: true }).selectOption('always')
  await expect(conditions).toHaveCount(0)
  await save()
  expect((await savedObject('b'))?.showWhen ?? null).toBeNull()
})

test('Shape: a clock’s Format and Seconds paint on the real stage', async () => {
  await reset()
  await row('ck').click()
  await inspector().locator('select[title="Clock format"]').selectOption('24')
  await inspector().getByLabel('Seconds', { exact: true }).check()
  await save()
  const clock = await stageObject('ck')
  await expect.poll(async () => (await clock.innerText()).trim(), { timeout: 5_000 }).toMatch(/^\d{2}:\d{2}:\d{2}$/)

  await inspector().locator('select[title="Clock format"]').selectOption('12')
  await inspector().getByLabel('Seconds', { exact: true }).uncheck()
  await save()
  await expect.poll(async () => (await clock.innerText()).trim(), { timeout: 5_000 }).toMatch(/^\d{1,2}:\d{2}\s?(AM|PM)$/i)
})

test('Shape: a timer’s Format and Overrun colour paint on the real stage', async () => {
  await reset()
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 1 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'timer:hide', false)
  await row('tm').click()
  await inspector().locator('select[title="Timer format"]').selectOption('hms')
  await setHex(inspector().getByLabel('Overrun color', { exact: true }), '00ff00')
  await save()
  expect((await savedObject('tm'))?.timer).toMatchObject({ format: 'hms', overrunColor: '#00ff00' })

  const digits = (await stageObject('tm')).locator('[data-stage-timer]')
  await expect.poll(async () => (await digits.innerText()).trim(), { timeout: 5_000 }).toMatch(/^-?\d+:\d{2}:\d{2}$/)
  await invoke(h.page, 'timer:start')
  await expect.poll(async () => (await digits.innerText()).trim(), { timeout: 8_000 }).toMatch(/^-/)
  await expect.poll(() => digits.evaluate((el) => getComputedStyle(el).color), { timeout: 5_000 }).toBe('rgb(0, 255, 0)')
  await invoke(h.page, 'timer:pause')
  await invoke(h.page, 'timer:reset')
})

test('Shape: a message box flashes in its colour when a message goes up, and not once Flash is off', async () => {
  await reset()
  await invoke(h.page, 'program:stageMessage', null)
  await row('ms').click()
  await inspector().getByLabel('Flash when shown', { exact: true }).check()
  await setHex(inspector().getByLabel('Flash color', { exact: true }), '00ff00')
  await save()
  expect((await savedObject('ms'))?.flash).toEqual({ on: true, color: '#00ff00' })

  await invoke(h.page, 'program:stageMessage', `${P} flash one`)
  const flash = (await stageObject('ms')).locator('[data-stage-flash]')
  await expect(flash).toHaveCount(1)
  expect(await flash.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--stage-flash'))).toBe('#00ff00')

  await invoke(h.page, 'program:stageMessage', null)
  await inspector().getByLabel('Flash when shown', { exact: true }).uncheck()
  await save()
  await invoke(h.page, 'program:stageMessage', `${P} flash two`)
  await expect((await stageObject('ms')).getByText(`${P} flash two`)).toBeVisible()
  await expect((await stageObject('ms')).locator('[data-stage-flash]')).toHaveCount(0)
  await invoke(h.page, 'program:stageMessage', null)
})

test('Shape: an output box’s Show name puts its caption on the real stage, or leaves it off', async () => {
  await reset()
  await row('o1').click()
  const caption = async (): Promise<Locator> => (await stageObject('o1')).locator('[data-stage-caption]')
  await expect(inspector().getByLabel('Show name', { exact: true })).toBeChecked()
  await expect(await caption()).toHaveCount(1)
  await inspector().getByLabel('Show name', { exact: true }).uncheck()
  await save()
  await expect(await caption()).toHaveCount(0)
  await inspector().getByLabel('Show name', { exact: true }).check()
  await save()
  await expect(await caption()).toHaveCount(1)
})

/* -------------------------------------------------------------- text tab */

test('Text: every Text look sets the style it owns', async () => {
  await reset()
  await row('a').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  for (const look of TEXT_LOOKS) {
    await inspector().locator(`button[title="${look.name} — ${look.tip}"]`).click()
    await save()
    const style = (await savedObject('a'))?.style as TextStyle
    expect(style, look.name).toMatchObject(look.patch as Partial<TextStyle>)
  }
})

test('Text: B, I, U and S by click style the words on the canvas and the stage', async () => {
  await reset()
  await row('a').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  const press = (title: RegExp): Promise<void> => inspector().getByTitle(title).click()
  await press(/^Bold/)
  await save()
  const once = (await savedObject('a'))?.style.fontWeight
  await press(/^Bold/)
  await save()
  const twice = (await savedObject('a'))?.style.fontWeight
  expect([once, twice].sort()).toEqual([400, 700])
  const before = (await savedObject('a'))?.style
  await press(/^Italic/)
  await press(/^Underline/)
  await press(/^Strikethrough$/)
  await save()
  const after = (await savedObject('a'))?.style
  expect(after).toMatchObject({ italic: !before?.italic, underline: !before?.underline, strikethrough: !before?.strikethrough })
  const words = (await stageObject('a')).locator('> div')
  await expect(words).toHaveCSS('font-style', 'italic')
  await expect(words).toHaveCSS('text-decoration-line', /underline/)
  await expect(words).toHaveCSS('text-decoration-line', /line-through/)
})

test('Text: Autofit "Scale to fit" grows small words to the box; Off leaves them at their size', async () => {
  await reset()
  await row('a').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  const size = inspector().getByLabel('Font size', { exact: true })
  await size.fill('20')
  await size.press('Enter')
  const autofit = inspector().locator('select').filter({ has: h.page.locator('option[value="both"]') })
  await autofit.selectOption('off')
  await save()
  const leaf = (await stageObject('a')).locator('> div > div')
  const px = (): Promise<number> => leaf.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  // Off is the size as typed, at the scale the stage paints at (its 300-wide box's real width).
  const off = 20 * (await (await stageObject('a')).evaluate((el) => el.getBoundingClientRect().width / 300))
  await expect.poll(async () => Math.abs((await px()) - off), { timeout: 5_000 }).toBeLessThan(0.5)
  await autofit.selectOption('both')
  await save()
  await expect.poll(px, { timeout: 5_000 }).toBeGreaterThan(off * 2)
  expect((await savedObject('a'))?.style.autofit).toBe('both')
})

test('Text: unticking Transparent fill brings back the colour it had, not white', async () => {
  await reset()
  await row('a').click()
  await editor().getByRole('tab', { name: 'Text', exact: true }).click()
  await setHex(inspector().getByTitle('Text color').last(), '#ff6600')
  const transparent = inspector().getByLabel('Transparent fill (outline only)')
  await transparent.check()
  await expect(canvas().locator('[data-stage-object-id="a"] > div')).toHaveCSS('color', 'rgba(0, 0, 0, 0)')
  await transparent.uncheck()
  await expect(canvas().locator('[data-stage-object-id="a"] > div')).toHaveCSS('color', 'rgb(255, 102, 0)')
  await save()
  expect((await savedObject('a'))?.style.color).toBe('#ff6600')
})

/* ----------------------------------------------------- a slide's timer layer */

test('a slide’s timer layer shrinks its digits to fit a small box, as a text box does', async () => {
  const layerId = `${P}-timer-layer`
  const slide: Slide = {
    id: `${P}-timer-slide`,
    kind: 'text',
    background: { type: 'solid', value: '#000000' },
    transition: { kind: 'none', duration: 0 },
    layers: [
      {
        id: layerId,
        kind: 'timer',
        name: 'Timer',
        rect: { x: 100, y: 100, w: 240, h: 90 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        format: 'ms',
        showSessionName: false,
        hideWhenInactive: false,
        onEnd: 'zero',
        onOverrun: 'color',
        style: defaultTextStyle({ fontSize: 220, autofit: 'shrink', padding: 0 })
      }
    ]
  } as unknown as Slide
  const now = Date.now()
  await invoke(h.page, 'library:saveItem', {
    id: `${P}-item`,
    kind: 'presentation',
    name: `${P} Timer`,
    color: '#8b9cf5',
    tags: [],
    slides: [slide],
    createdAt: now,
    updatedAt: now
  })
  await invoke(h.page, 'timer:set', { mode: 'countdown', duration: 300 })
  await invoke(h.page, 'timer:reset')
  await invoke(h.page, 'program:show', { type: 'slide', itemId: `${P}-item`, slideIndex: 0, slide })

  const win = await awaitWindow(AUDIENCE.id)
  const layer = win.locator(`[data-slide-layer="${layerId}"]`)
  await expect(layer).toBeVisible()
  const fits = (): Promise<{ box: { w: number; h: number }; digits: { w: number; h: number }; text: string }> =>
    layer.evaluate((el) => {
      const b = el.getBoundingClientRect()
      const spans = el.querySelectorAll('span')
      const d = spans[spans.length - 1]!.getBoundingClientRect()
      return { box: { w: b.width, h: b.height }, digits: { w: d.width, h: d.height }, text: spans[spans.length - 1]!.textContent ?? '' }
    })
  await expect.poll(async () => (await fits()).text, { timeout: 5_000 }).toMatch(/\d:\d\d/)
  await expect
    .poll(async () => {
      const f = await fits()
      return f.digits.w <= f.box.w + 1 && f.digits.h <= f.box.h + 1
    }, { timeout: 5_000, message: 'the digits spilled out of the timer’s box' })
    .toBe(true)
  await invoke(h.page, 'program:clear')
})
