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
import { invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState, StageLayout } from '../../src/shared/types'

let h: Harness
let userData = ''
let STAGE: Output
let AUDIENCE: Output
const switchedOff: string[] = []

const P = '117'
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

const words = (id: string, text: string, x: number, y = 100): Record<string, unknown> => ({
  id,
  kind: 'text',
  text,
  rect: { x, y, w: 300, h: 150 },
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

async function openEditor(id: string): Promise<void> {
  await h.page.evaluate((layoutId) => {
    const S = (window as unknown as { __STORE__: { getState: () => { openStageEditor: (id: string) => void } } }).__STORE__
    S.getState().openStageEditor(layoutId)
  }, id)
  await expect(editor().locator(`[data-stage-layout="${id}"]`)).toHaveAttribute('aria-pressed', 'true')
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
  await invoke(h.page, 'program:updateOutput', STAGE.id, { role: 'stage', stageLayoutId: LAYOUT })
  await invoke(h.page, 'library:saveStageLayout', layoutOf(LAYOUT, `${P} Layout`, [words('a', 'One', 100), words('b', 'Two', 600)]))
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(STAGE.id)
  await awaitWindow(AUDIENCE.id)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'program:stageMessage', null).catch(() => undefined)
    await invoke(h.page, 'program:blackout', false).catch(() => undefined)
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const o of await invoke<Output[]>(h.page, 'program:outputs').catch(() => [] as Output[])) {
      if (o.name.startsWith(P)) await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
    for (const id of switchedOff) await invoke(h.page, 'program:updateOutput', id, { enabled: true }).catch(() => undefined)
    const layouts = (await invoke<{ stageLayouts: StageLayout[] }>(h.page, 'library:snapshot').catch(() => ({ stageLayouts: [] as StageLayout[] }))).stageLayouts
    for (const l of layouts) if (l.id.startsWith(P) || l.name.startsWith(P)) await invoke(h.page, 'library:deleteStageLayout', l.id).catch(() => undefined)
  }
  await h?.close()
})

test('with a menu or a dialog open, the editor keeps the app’s keys from the live deck', async () => {
  await openEditor(LAYOUT)
  // A dialog: an unsaved change, then Cancel asks whether to discard it.
  await editor().locator('[data-stage-add="clock"]').click()
  await editor().getByRole('button', { name: 'Cancel' }).click()
  await expect(h.page.getByRole('dialog')).toBeVisible()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout, 'Shift+B blacked the room out from behind the dialog').toBe(false)
  // Escape is the dialog's own: it closes, and the editor stays.
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('dialog')).toHaveCount(0)
  await expect(editor()).toBeVisible()

  // A menu: the canvas's.
  await editor().locator('[data-stage-canvas]').click({ button: 'right', position: { x: 20, y: 20 } })
  await expect(h.page.getByRole('menu')).toBeVisible()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout, 'Shift+B blacked the room out from behind the menu').toBe(false)
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('menu')).toHaveCount(0)
  await expect(editor()).toBeVisible()

  // With nothing open the editor's own keys are back (Shift+B still goes nowhere).
  await blank()
  await h.page.keyboard.press('Shift+B')
  await h.page.waitForTimeout(300)
  expect((await program()).blackout).toBe(false)
  await leaveEditor()
})
