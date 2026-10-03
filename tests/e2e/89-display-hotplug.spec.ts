/**
 * Monitors plugged in and pulled out while the app runs.
 *
 * Unplugging a screen on air used to be handled by a rebuild that never ran:
 * the output lost its monitor before the check that looked for it. An output
 * with no theme was deleted, leaving its window wherever the system put it,
 * with nothing left for Esc to switch off. One with a theme stayed switched on
 * and opened full screen on the primary display at every go-live — usually
 * over the operator's own screen. A monitor plugged in on air got an output
 * switched on, and no window until the next go-live.
 *
 * Nobody can pull a cable in a test run, so these hand the main process extra
 * monitors: `screen.getAllDisplays()` reports them and the display-added and
 * display-removed events fire, exactly as Electron does when a cable moves.
 * Everything downstream — windows.ts, program.ts, the projection windows — is
 * the real code. A fake monitor has the primary display's bounds, so its
 * window opens on the real screen, as every other output spec's windows do.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState } from '../../src/shared/types'

let h: Harness

const FAKE_A = 990_001
const FAKE_B = 990_002
const FAKE_C = 990_003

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
    for (const id of [FAKE_A, FAKE_B, FAKE_C]) await unplug(id).catch(() => undefined)
  }
  await h?.close()
})

/* ------------------------------------------------------------- harness */

/**
 * A monitor arrives, the way Electron reports one. Its name is the monitor's
 * own: the same monitor back on another id keeps it.
 */
async function plug(id: number, label = `E2E monitor ${id}`): Promise<void> {
  await h.app.evaluate(({ screen }, [displayId, name]) => {
    const g = globalThis as unknown as { __fakeDisplays: { list: Array<{ id: number }> } }
    if (g.__fakeDisplays.list.some((d) => d.id === displayId)) return
    const display = { ...screen.getPrimaryDisplay(), id: displayId, label: name, internal: false }
    g.__fakeDisplays.list.push(display)
    screen.emit('display-added', {}, display)
  }, [id, label] as const)
}

/** A monitor goes away. */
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

/** The output on a monitor, once the app has made or moved one there. */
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

/** Waits for an output's window to open and its page to mount, so a key pressed in it is heard. */
async function awaitWindow(id: string, what: string): Promise<void> {
  await until(async () => windowFor(id) !== null, Boolean, `the window for ${what} never opened`, 20_000)
  const win = windowFor(id)!
  await win.waitForLoadState('domcontentloaded')
  await win.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, undefined, { timeout: 10_000 })
}

async function awaitNoWindow(id: string, what: string): Promise<void> {
  await until(async () => windowFor(id) === null, Boolean, `the window for ${what} never closed`)
}

/* --------------------------------------------------------------- tests */

let screenA: Output

test('a monitor plugged in off air arrives switched on, and opens at go-live', async () => {
  await plug(FAKE_A)
  screenA = await outputOn(FAKE_A)
  expect(screenA.enabled, 'a screen plugged in before the service is one the church means to use').toBe(true)
  expect(windowFor(screenA.id), 'nothing appears before going live').toBeNull()

  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(screenA.id, 'the plugged-in monitor')
  expect((await program()).live).toBe(true)
})

test('unplugging a monitor on air closes its window, keeps its output, and stays on air', async () => {
  await unplug(FAKE_A)
  await awaitNoWindow(screenA.id, 'the unplugged monitor')

  const after = await program()
  const kept = after.outputs.find((o) => o.id === screenA.id)
  expect(kept, 'an unplugged screen with no theme was thrown away').toBeDefined()
  expect(kept!.displayId, 'it remembers which monitor it was').toBe(FAKE_A)
  expect(kept!.enabled, 'its switch is its own, not the cable’s').toBe(true)
  expect(after.live, 'a pulled cable is not the operator going off air').toBe(true)

  // And nothing reopens it somewhere else — the primary display is the operator's.
  await h.page.waitForTimeout(1500)
  expect(windowFor(screenA.id), 'the unplugged screen reopened on another display').toBeNull()
})

test('going live again does not open an unplugged screen anywhere', async () => {
  // A theme is what used to keep an unplugged output switched on and send it to the primary display.
  await invoke(h.page, 'program:updateOutput', screenA.id, { scriptureLayoutId: 'layout-scripture' })
  const spare = await invoke<Output>(h.page, 'program:addOutput', '89 Spare', null, { windowed: true })

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:setLive', true)
  await awaitWindow(spare.id, 'the placeholder')
  await h.page.waitForTimeout(1500)
  expect(windowFor(screenA.id), 'an unplugged screen opened at go-live').toBeNull()
  expect((await program()).outputs.find((o) => o.id === screenA.id)?.enabled).toBe(true)
})

test('the same monitor plugged back in reopens its screen by itself', async () => {
  await plug(FAKE_A)
  await awaitWindow(screenA.id, 'the monitor plugged back in')
  const after = await program()
  expect(after.live).toBe(true)
  expect(after.outputs.find((o) => o.id === screenA.id)?.scriptureLayoutId, 'its theme came back with it').toBe(
    'layout-scripture'
  )
})

test('a monitor back on a new id takes up the screen it was', async () => {
  await unplug(FAKE_A)
  await awaitNoWindow(screenA.id, 'the unplugged monitor')
  // The same monitor, renumbered: Windows does this across a reboot or another port.
  await plug(FAKE_B, `E2E monitor ${FAKE_A}`)

  const moved = await outputOn(FAKE_B)
  expect(moved.id, 'the same screen, not a second one').toBe(screenA.id)
  await awaitWindow(screenA.id, 'the screen on its new id')
  const onB = (await program()).outputs.filter((o) => o.displayId === FAKE_B)
  expect(onB.length, 'one output per monitor').toBe(1)
})

test('a new monitor plugged in on air arrives switched off, and switching it on opens it at once', async () => {
  await plug(FAKE_C)
  const fresh = await outputOn(FAKE_C)
  expect(fresh.enabled, 'a monitor plugged in mid-service must not light up by itself').toBe(false)
  await h.page.waitForTimeout(1000)
  expect(windowFor(fresh.id)).toBeNull()

  await invoke(h.page, 'program:updateOutput', fresh.id, { enabled: true })
  await awaitWindow(fresh.id, 'the new monitor, switched on')
  expect((await program()).live).toBe(true)

  // Esc on its window switches it off: the output is still there to switch.
  const win = windowFor(fresh.id)!
  await win.keyboard.press('Escape').catch(() => undefined)
  await awaitNoWindow(fresh.id, 'the new monitor after Esc')
  expect((await program()).outputs.find((o) => o.id === fresh.id)?.enabled).toBe(false)
})
