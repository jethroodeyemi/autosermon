/**
 * Screens, 12 Oct.
 *
 * - Settings → Outputs maps the monitors as the computer arranges them, each
 *   in its colour, and Identify puts each one's number and name on the
 *   monitor itself for a few seconds, as ProPresenter does.
 * - The output comes on as the app opens when a switched-on screen is on
 *   another monitor or is a placeholder (Output on at launch); never over the
 *   only screen there is.
 * - On a Mac an output is not in simple full screen, which set the whole
 *   app to hide the Dock and menu bar while it was in front.
 */
import { expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Output, ProgramState, Settings } from '../../src/shared/types'

const FAKE = 995_501
const identifyWindows = (h: Harness): number => h.app.windows().filter((w) => w.url().startsWith('data:text/html')).length

test.describe.configure({ mode: 'serial' })

test('the monitors are mapped as arranged, each in its colour, and Identify names each on itself', async () => {
  const h = await launch()
  try {
    // Another monitor, to the right of the ones this computer has.
    await h.app.evaluate(({ screen }, id) => {
      const real = screen.getAllDisplays.bind(screen)
      const primary = screen.getPrimaryDisplay()
      const right = Math.max(...real().map((d) => d.bounds.x + d.bounds.width))
      const fake = { ...primary, id, label: '155 right', internal: false, bounds: { ...primary.bounds, x: right } }
      screen.getAllDisplays = () => [...real(), fake as ReturnType<typeof real>[number]]
      screen.emit('display-added', {}, fake)
    }, FAKE)
    // Nothing opens over the operator's screens.
    for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
      if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    }
    await h.page.evaluate(() => {
      ;(window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__.getState().setSettingsPage('display')
    })

    const map = h.page.locator('[data-display-map]')
    await expect(map).toBeVisible()
    const tiles = map.locator('[data-display]')
    const count = (await invoke<unknown[]>(h.page, 'program:displays')).length
    await expect(tiles).toHaveCount(count)
    const colors = await tiles.evaluateAll((els) => els.map((el) => el.getAttribute('data-display-color')))
    expect(new Set(colors).size, 'two monitors share a colour').toBe(colors.length)
    // The one on the right is drawn on the right.
    const fakeTile = map.locator(`[data-display="${FAKE}"]`)
    await expect(fakeTile).toContainText(String(count))
    const boxes = await tiles.evaluateAll((els) => els.map((el) => ({ id: el.getAttribute('data-display'), left: el.getBoundingClientRect().left })))
    const fakeLeft = boxes.find((b) => b.id === String(FAKE))!.left
    expect(boxes.filter((b) => b.id !== String(FAKE)).every((b) => b.left < fakeLeft)).toBe(true)

    // Identify: one window on each monitor, gone by itself.
    await h.page.getByRole('button', { name: 'Identify', exact: true }).click()
    await expect.poll(() => identifyWindows(h)).toBe(count)
    const page = h.app.windows().find((w) => w.url().startsWith('data:text/html'))!
    await expect(page.locator('body')).toContainText('AutoSermon')
    await expect.poll(() => identifyWindows(h), { timeout: 10_000 }).toBe(0)
  } finally {
    await h.close()
  }
})

test('the output comes on as the app opens with a placeholder switched on, and not with the setting off', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-155-'))
  const env = { AUTOSERMON_E2E_OUTPUT_ON_LAUNCH: '1' }
  // First run: a placeholder, every real screen off.
  let h = await launch({ userData, env })
  const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
  try {
    for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
      if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
    }
    // Nothing switched on but the operator's own screen, or nothing at all: off.
    expect((await program()).live).toBe(false)
    await invoke(h.page, 'program:addOutput', '155 Placeholder', null, { windowed: true })
    expect((await invoke<Settings>(h.page, 'settings:get')).display.outputOnLaunch).toBe(true)
  } finally {
    await h.app.close()
  }

  h = await launch({ userData, env })
  try {
    await expect.poll(async () => (await program()).live, { timeout: 15_000 }).toBe(true)
    // Settings → Outputs → Screens on at launch, off.
    await h.page.evaluate(() => {
      ;(window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string) => void } } }).__STORE__.getState().setSettingsPage('display')
    })
    const toggle = h.page.locator('[title^="Screens on at launch — currently"]')
    await expect(toggle).toHaveAttribute('title', 'Screens on at launch — currently on')
    await toggle.click()
    await expect.poll(async () => (await invoke<Settings>(h.page, 'settings:get')).display.outputOnLaunch).toBe(false)

    // On a Mac, a display-bound output is not in simple full screen (which hid the Dock app-wide).
    if (process.platform === 'darwin') {
      for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
        if (!o.windowed) await invoke(h.page, 'program:updateOutput', o.id, { enabled: true })
      }
      await invoke(h.page, 'program:setLive', true)
      await expect
        .poll(() => h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).length))
        .toBeGreaterThan(0)
      const simple = await h.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isAlwaysOnTop()).map((w) => w.isSimpleFullScreen()))
      expect(simple.every((on) => !on), 'an output put the app in simple full screen').toBe(true)
      await invoke(h.page, 'program:setLive', false)
    }
  } finally {
    await h.app.close()
  }

  h = await launch({ userData, env })
  try {
    await h.page.waitForTimeout(2500)
    expect((await program()).live, 'the output came on with Screens on at launch off').toBe(false)
  } finally {
    await h.close()
  }
})

test('with one monitor, a placeholder switched on does not open the output over it at launch', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'autosermon-e2e-155-one-'))
  const env = { AUTOSERMON_E2E_OUTPUT_ON_LAUNCH: '1' }
  let h = await launch({ userData, env })
  if ((await invoke<unknown[]>(h.page, 'program:displays')).length !== 1) {
    await h.close()
    test.skip(true, 'needs a computer with one monitor')
  }
  try {
    // The monitor's own screen on, as a laptop alone has it, and a placeholder beside it.
    for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
      if (!o.windowed) await invoke(h.page, 'program:updateOutput', o.id, { enabled: true })
    }
    await invoke(h.page, 'program:addOutput', '155 One-monitor placeholder', null, { windowed: true })
  } finally {
    await h.app.close()
  }

  h = await launch({ userData, env })
  try {
    await h.page.waitForTimeout(2500)
    expect((await invoke<ProgramState>(h.page, 'program:state')).live, 'the output opened over the only monitor').toBe(false)
  } finally {
    await h.close()
  }
})
