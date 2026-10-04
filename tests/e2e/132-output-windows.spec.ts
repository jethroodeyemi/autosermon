/**
 * Output windows and monitors: what a movable window does when the monitor it
 * was opened on goes away, and where a window is put when a monitor changes.
 *
 * Spec 89 pulls cables on screens that belong to a monitor. A "Movable window"
 * belongs to none: the operator drags it where they like. It used to keep the
 * monitor id it was made from, so unplugging that monitor closed it, and
 * dragging it to another one snapped it back. These hand the main process
 * extra monitors, exactly as spec 89 does, and read the real windows.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState } from '../../src/shared/types'

let h: Harness

const FAKE_A = 990_011
const FAKE_B = 990_012

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await h.app.evaluate(({ screen }) => {
    const g = globalThis as unknown as { __fakeDisplays?: { list: unknown[] } }
    if (g.__fakeDisplays) return
    const real = screen.getAllDisplays.bind(screen)
    const fakes = { list: [] as unknown[] }
    g.__fakeDisplays = fakes
    screen.getAllDisplays = () => [...real(), ...(fakes.list as ReturnType<typeof real>)]
  })
  await invoke(h.page, 'program:setLive', false)
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const id of [FAKE_A, FAKE_B]) await unplug(id).catch(() => undefined)
  }
  await h?.close()
})

/* ------------------------------------------------------------- harness */

async function plug(id: number, label = `E2E monitor ${id}`): Promise<void> {
  await h.app.evaluate(({ screen }, [displayId, name]) => {
    const g = globalThis as unknown as { __fakeDisplays: { list: Array<{ id: number }> } }
    if (g.__fakeDisplays.list.some((d) => d.id === displayId)) return
    const display = { ...screen.getPrimaryDisplay(), id: displayId, label: name, internal: false }
    g.__fakeDisplays.list.push(display)
    screen.emit('display-added', {}, display)
  }, [id, label] as const)
}

async function unplug(id: number): Promise<void> {
  await h.app.evaluate(({ screen }, displayId) => {
    const g = globalThis as unknown as { __fakeDisplays: { list: Array<{ id: number }> } }
    const gone = g.__fakeDisplays.list.find((d) => d.id === displayId)
    if (!gone) return
    g.__fakeDisplays.list = g.__fakeDisplays.list.filter((d) => d.id !== displayId)
    screen.emit('display-removed', {}, gone)
  }, id)
}

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string, ms = 15_000): Promise<T> {
  const deadline = Date.now() + ms
  let last = await read()
  while (Date.now() < deadline) {
    last = await read()
    if (ok(last)) return last
    await h.page.waitForTimeout(100)
  }
  throw new Error(`${what}: last saw ${JSON.stringify(last)}`)
}

const outputOn = (displayId: number): Promise<Output> =>
  until(
    () => program().then((p) => p.outputs.find((o) => !o.windowed && o.displayId === displayId)),
    (o) => o !== undefined,
    `no output on monitor ${displayId}`
  ) as Promise<Output>

function windowFor(id: string): Page | null {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.windows().find((w) => w.url().includes('projection.html') && w.url().includes(needle)) ?? null
}

async function awaitWindow(id: string, what: string): Promise<void> {
  await until(async () => windowFor(id) !== null, Boolean, `the window for ${what} never opened`, 20_000)
  const win = windowFor(id)!
  await win.waitForLoadState('domcontentloaded')
  await win.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, undefined, { timeout: 10_000 })
}

/** The bounds of an output's real BrowserWindow, found by its page. */
async function boundsOf(id: string): Promise<{ x: number; y: number; width: number; height: number }> {
  const needle = `output=${encodeURIComponent(id)}`
  return h.app.evaluate(({ BrowserWindow }, n) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('projection.html') && w.webContents.getURL().includes(n))
    if (!win) throw new Error('no such output window')
    return win.getBounds()
  }, needle)
}

/* --------------------------------------------------------------- tests */

let moved: Output

test('a screen made a movable window outlives its monitor, and keeps its place when the screens change', async () => {
  await plug(FAKE_A)
  const first = await outputOn(FAKE_A)
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(first.id, 'the plugged-in monitor')

  // Switching it to a movable window (what the Outputs card does) sends only that flag.
  await invoke(h.page, 'program:updateOutput', first.id, { windowed: true })
  moved = (await program()).outputs.find((o) => o.id === first.id) as Output
  expect(moved.windowed).toBe(true)
  await awaitWindow(first.id, 'the movable window')

  // The operator drags it somewhere of their own choosing; a screen change must not drag it back.
  const dragged = { x: 120, y: 90, width: 700, height: 400 }
  await h.app.evaluate(({ BrowserWindow, screen }, [n, b]) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('projection.html') && w.webContents.getURL().includes(n as string))
    win!.setBounds(b as Electron.Rectangle)
    const display = screen.getPrimaryDisplay()
    screen.emit('display-metrics-changed', {}, display, ['bounds'])
  }, [`output=${encodeURIComponent(first.id)}`, dragged] as const)
  await h.page.waitForTimeout(600)
  expect(await boundsOf(first.id), 'a movable window was snapped to a monitor').toEqual(dragged)

  // The monitor it was made from is unplugged.
  await unplug(FAKE_A)
  await h.page.waitForTimeout(1500)
  expect(windowFor(first.id), 'unplugging its old monitor closed a window that belongs to no monitor').not.toBeNull()
  const after = await program()
  expect(after.outputs.find((o) => o.id === first.id)?.enabled).toBe(true)
  expect(after.live, 'a movable window going with a monitor took the program off air').toBe(true)
  expect(await boundsOf(first.id)).toEqual(dragged)
})

test('one screen change is announced to the desk once', async () => {
  await h.page.evaluate(() => {
    const w = window as unknown as { __DC__?: number; autosermon: { on: (cb: (e: { type: string }) => void) => () => void } }
    w.__DC__ = 0
    w.autosermon.on((e) => {
      if (e.type === 'displays:changed') w.__DC__ = (w.__DC__ ?? 0) + 1
    })
  })
  const heard = (): Promise<number> => h.page.evaluate(() => (window as unknown as { __DC__?: number }).__DC__ ?? 0)

  await plug(FAKE_B)
  await h.page.waitForTimeout(1000)
  expect(await heard(), 'plugging a monitor in').toBe(1)

  await unplug(FAKE_B)
  await h.page.waitForTimeout(1000)
  expect(await heard(), 'taking it out again').toBe(2)
})
