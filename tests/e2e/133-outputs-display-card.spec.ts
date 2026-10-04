/**
 * Settings → Outputs: the Display card and its per-output blocks, driven
 * through the real controls (click, select, right-click), not only IPC.
 *
 * The one real bug this spec exists to catch: turning a monitor's output
 * into a "Movable window" used to hand that monitor to a brand-new output
 * that came up switched ON — a second, full-screen, always-on-top window on
 * the exact screen the operator just took off auto-duty (onboarding's own
 * "Not now" does the same patch, so a one-screen laptop hit this on day one).
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState } from '../../src/shared/types'

let h: Harness

/** Everything this spec writes carries this prefix (rule 6). */
const P = '133'

const FAKE_A = 993_031
const FAKE_B = 993_032

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  h = await launch()
  await h.app.evaluate(({ screen }) => {
    const g = globalThis as unknown as { __fakeDisplays133?: { list: unknown[] } }
    if (g.__fakeDisplays133) return
    const real = screen.getAllDisplays.bind(screen)
    const fakes = { list: [] as unknown[] }
    g.__fakeDisplays133 = fakes
    screen.getAllDisplays = () => [...real(), ...(fakes.list as ReturnType<typeof real>)]
  })
  await invoke(h.page, 'program:setLive', false)
  await h.page.evaluate(() => {
    const S = (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__
    S.getState().setSettingsPage('display')
  })
})

test.afterAll(async () => {
  if (h) {
    await invoke(h.page, 'program:setLive', false).catch(() => undefined)
    for (const id of [FAKE_A, FAKE_B]) await unplug(id).catch(() => undefined)
    // Leave exactly one output behind, as a fresh install has.
    const outputs = await invoke<Output[]>(h.page, 'program:outputs').catch(() => [])
    for (const o of outputs.filter((x) => x.windowed)) {
      await invoke(h.page, 'program:removeOutput', o.id).catch(() => undefined)
    }
  }
  await h?.close()
})

/* ------------------------------------------------------------- harness */

async function plug(id: number, label = `133 monitor ${id}`): Promise<void> {
  await h.app.evaluate(({ screen }, [displayId, name]) => {
    const g = globalThis as unknown as { __fakeDisplays133: { list: Array<{ id: number }> } }
    if (g.__fakeDisplays133.list.some((d) => d.id === displayId)) return
    const display = { ...screen.getPrimaryDisplay(), id: displayId, label: name, internal: false }
    g.__fakeDisplays133.list.push(display)
    screen.emit('display-added', {}, display)
  }, [id, label] as const)
}

async function unplug(id: number): Promise<void> {
  await h.app.evaluate(({ screen }, displayId) => {
    const g = globalThis as unknown as { __fakeDisplays133: { list: Array<{ id: number }> } }
    const gone = g.__fakeDisplays133.list.find((d) => d.id === displayId)
    if (!gone) return
    g.__fakeDisplays133.list = g.__fakeDisplays133.list.filter((d) => d.id !== displayId)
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

/** The output block in Settings → Outputs, scoped by its `data-output` hook. */
// `data-output` marks both the monitor-grid tile and the control block below
// it; `.last()` is the block, matching 41-multi-output's own convention.
const block = (id: string) => h.page.locator(`[data-output="${id}"]`).last()

/* --------------------------------------------------------------- tests */

test('B1: "Movable window" on a monitor does not hand that monitor to a second, switched-on output', async () => {
  await plug(FAKE_A)
  const before = await outputOn(FAKE_A)

  const display = block(before.id).locator('select[title="Display"]')
  await expect(display).toHaveValue(String(FAKE_A))
  await display.selectOption('window')

  const afterSelect = await until(
    () => program().then((p) => p.outputs.find((o) => o.id === before.id)),
    (o) => o?.windowed === true,
    'the Display select never turned the output into a movable window'
  )
  expect(afterSelect?.windowed).toBe(true)
  // A placeholder is "no display backs it" (Output.windowed) — the monitor
  // id it just left must not linger.
  expect(afterSelect?.displayId).toBeNull()

  // The freed monitor gets a fresh output of its own (every connected
  // monitor does), but it must not come up live: that is the exact bug.
  const state = await program()
  const onThatMonitor = state.outputs.filter((o) => o.id !== before.id && !o.windowed && o.displayId === FAKE_A)
  expect(onThatMonitor.length, 'the freed monitor should get exactly one replacement output').toBe(1)
  expect(onThatMonitor[0]!.enabled, 'it must not switch itself on just because its monitor was freed').toBe(false)

  // Going live must not light up a second, full-screen window on that screen.
  await invoke(h.page, 'program:updateOutput', afterSelect!.id, { enabled: true })
  await invoke(h.page, 'program:setLive', true)
  await h.page.waitForTimeout(800)
  expect(windowFor(onThatMonitor[0]!.id), 'a duplicate, full-screen window opened for the freed monitor').toBeNull()
  await invoke(h.page, 'program:setLive', false)

  // Clean up: the placeholder is always removable; unplugging then lets the
  // freed monitor's replacement (now disconnected) be thrown away too.
  await invoke(h.page, 'program:removeOutput', afterSelect!.id).catch(() => undefined)
  await unplug(FAKE_A)
  await invoke(h.page, 'program:removeOutput', onThatMonitor[0]!.id).catch(() => undefined)
})

test('B1: onboarding\'s own patch (windowed and enabled together) does not light up the freed monitor either', async () => {
  // OnboardingModal's "Not now" sends both fields in one patch, not only
  // `windowed`; the freed monitor must still come up off.
  await plug(FAKE_A)
  const on = await outputOn(FAKE_A)
  await invoke(h.page, 'program:updateOutput', on.id, { windowed: true, enabled: true })
  await until(
    () => program().then((p) => p.outputs.find((o) => o.id === on.id)),
    (o) => o?.windowed === true,
    "onboarding's patch never made it a movable window"
  )
  const state = await program()
  const onThatMonitor = state.outputs.filter((o) => o.id !== on.id && !o.windowed && o.displayId === FAKE_A)
  expect(onThatMonitor.length).toBe(1)
  expect(onThatMonitor[0]!.enabled).toBe(false)

  await invoke(h.page, 'program:removeOutput', on.id).catch(() => undefined)
  await unplug(FAKE_A)
  await invoke(h.page, 'program:removeOutput', onThatMonitor[0]!.id).catch(() => undefined)
})

test('the Display select moves a placeholder onto a free monitor, and shows "Disconnected" for one that is unplugged', async () => {
  await plug(FAKE_B)
  const placeholder = await invoke<Output>(h.page, 'program:addOutput', `${P} Placeholder`, null, { windowed: true })
  const row = block(placeholder.id).locator('select[title="Display"]')
  await expect(row).toHaveValue('window')

  await row.selectOption(String(FAKE_B))
  await until(
    () => program().then((p) => p.outputs.find((o) => o.id === placeholder.id)?.displayId ?? null),
    (id) => id === FAKE_B,
    'picking a monitor in the Display select never reached the output'
  )
  await expect(row).toHaveValue(String(FAKE_B))

  // Unplugging it leaves a disconnected tile and the select showing "Disconnected".
  await unplug(FAKE_B)
  await until(
    () => h.page.locator(`[data-disconnected][data-output="${placeholder.id}"]`).count(),
    (n) => n === 1,
    'the unplugged output never became a disconnected tile'
  )
  await expect(row).toHaveValue(String(FAKE_B))
  const selectedLabel = await row.evaluate((el: HTMLSelectElement) => el.selectedOptions[0]?.textContent)
  expect(selectedLabel).toBe('Disconnected')

  await invoke(h.page, 'program:removeOutput', placeholder.id)
})

test('B3: a monitor tile only reads LIVE while its output is actually switched on', async () => {
  await plug(FAKE_A)
  const on = await outputOn(FAKE_A)
  await invoke(h.page, 'program:updateOutput', on.id, { enabled: true })
  await invoke(h.page, 'program:setLive', true)

  const tile = h.page.locator(`[data-display="${FAKE_A}"]`)
  await expect(tile.getByText('LIVE', { exact: true })).toBeVisible()

  // Switching the output off must drop the LIVE badge, not just the window.
  await block(on.id).locator('[title="Enabled — currently on"]').click()
  await until(
    () => program().then((p) => p.outputs.find((o) => o.id === on.id)?.enabled),
    (v) => v === false,
    'the Enabled switch never disabled the output'
  )
  await expect(tile.getByText('LIVE', { exact: true })).toHaveCount(0)

  await invoke(h.page, 'program:setLive', false)
  await invoke(h.page, 'program:updateOutput', on.id, { enabled: true })
  await unplug(FAKE_A)
})
