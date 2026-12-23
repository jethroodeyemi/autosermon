/**
 * A video input's framing (Settings → Inputs), 21 Dec.
 *
 * - Zoom, Pan and Tilt frame the picture wherever the input shows: the
 *   preview in Settings and the screens. They are saved with the input.
 * - Auto framing runs in the operator window only while the input is shown
 *   somewhere, and lets go of the camera when it is not.
 * - Given a picture of a person moving, it finds them and the shot on the
 *   screens follows them. FRAMING_CLIP names a local .mjpeg of someone
 *   walking across a wide shot, which Chromium's fake camera plays. Without
 *   it, that test is skipped: the fake camera's own picture has nobody in it.
 *   FRAMING_SHOTS names a folder for captures of the screen as it follows.
 *
 * Chromium's fake camera stands in for the camera.
 */
import { expect, test, type Page } from '@playwright/test'
import { goTo, invoke, launch, type Harness } from './helpers'
import type { Output, Settings } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const clip = process.env.FRAMING_CLIP
let h: Harness
let audience: Output

type Store = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      void (window as unknown as Store).__STORE__.getState()[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const screen = (): Page | undefined => h.app.windows().find((w) => w.url().includes(`projection.html?output=${encodeURIComponent(audience.id)}`))
/** The transform on a video element, as the browser computed it: [scale, x, y]; null for none. */
const transformOf = (page: Page | undefined, selector: string): Promise<[number, number, number] | null> =>
  page
    ? page
        .evaluate((sel) => {
          const v = document.querySelector(sel) as HTMLVideoElement | null
          if (!v || v.readyState < 2) return null
          const m = getComputedStyle(v).transform
          if (!m || m === 'none') return [1, 0, 0] as [number, number, number]
          const n = m.slice(m.indexOf('(') + 1, -1).split(',').map(Number)
          return [n[0], n[4], n[5]] as [number, number, number]
        }, selector)
        .catch(() => null)
    : Promise.resolve(null)
const following = (): Promise<boolean> => h.page.evaluate(() => !!document.querySelector('video[data-auto-framing]'))

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true, args: clip ? [`--use-file-for-fake-video-capture=${clip}`] : [] })
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  audience = outputs.find((o) => o.role !== 'stage')!
  for (const o of outputs) if (o.id !== audience.id) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  audience = await invoke<Output>(h.page, 'program:updateOutput', audience.id, { enabled: true, windowed: true })
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('Zoom, Pan and Tilt frame the preview and are saved with the input', async () => {
  await store('setSettingsPage', 'inputs')
  await h.page.getByRole('button', { name: 'Add video input', exact: true }).click()
  const row = h.page.locator('[data-video-input-row]')
  await expect(row).toHaveCount(1)
  await expect.poll(() => transformOf(h.page, '[data-video-input-row] video'), { timeout: 15_000 }).toEqual([1, 0, 0])

  const press = async (label: string, key: string, times: number): Promise<void> => {
    await row.getByLabel(label).focus()
    for (let i = 0; i < times; i++) await h.page.keyboard.press(key)
  }
  await press('Video input 1 zoom', 'ArrowRight', 10)
  await press('Video input 1 pan', 'ArrowLeft', 40)
  await press('Video input 1 tilt', 'ArrowRight', 20)
  await expect.poll(async () => (await settings()).inputs.video[0]?.framing).toEqual({ zoom: 2, x: 0.3, y: 0.4, follow: false })
  await expect(row).toContainText('2.0×')
  // Zoomed in twice, the picture moved right and down to bring the left and the top toward the middle.
  const [scale, x, y] = (await transformOf(h.page, '[data-video-input-row] video'))!
  expect(scale).toBeCloseTo(2)
  expect(x).toBeGreaterThan(0)
  expect(y).toBeGreaterThan(0)

  // Reset is the whole picture again, and nothing is kept.
  await row.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect.poll(async () => 'framing' in (await settings()).inputs.video[0]).toBe(false)
  await expect.poll(() => transformOf(h.page, '[data-video-input-row] video')).toEqual([1, 0, 0])
})

test('the screens show the framed shot', async () => {
  const input = (await settings()).inputs.video[0]
  await invoke(h.page, 'settings:patch', { inputs: { ...(await settings()).inputs, video: [{ ...input, framing: { zoom: 2, x: 0.3, y: 0.4, follow: false } }] } })
  await goTo(h.page, 'service')
  await invoke(h.page, 'program:setLive', true)
  await invoke(h.page, 'program:showVideoInput', input.id)
  await expect.poll(() => Boolean(screen()), { timeout: 15_000 }).toBe(true)
  await expect.poll(async () => (await transformOf(screen(), '[data-program-video-input] video'))?.[0], { timeout: 15_000 }).toBeCloseTo(2)
  const [, x, y] = (await transformOf(screen(), '[data-program-video-input] video'))!
  expect(x).toBeGreaterThan(0)
  expect(y).toBeGreaterThan(0)
})

test('Auto framing runs only while the input is shown, and lets the camera go after', async () => {
  const input = (await settings()).inputs.video[0]
  await store('setSettingsPage', 'inputs')
  const row = h.page.locator('[data-video-input-row]')
  await row.getByLabel('Video input 1 auto framing').click()
  await expect.poll(async () => (await settings()).inputs.video[0]?.framing?.follow).toBe(true)
  await expect.poll(following).toBe(true)
  // Loaded and looking: the fake camera's own picture has nobody in it; a clip of someone has them found.
  await expect(row.locator('[data-auto-framing-status]')).toHaveAttribute('data-auto-framing-status', clip ? 'following' : 'looking', { timeout: 60_000 })
  expect(await invoke<string[]>(h.page, 'inputs:inUse')).toEqual([input.id])

  // Shown nowhere: the screens clear it and Settings is left.
  await goTo(h.page, 'service')
  await invoke(h.page, 'program:clearVideoInput')
  await expect.poll(() => invoke<string[]>(h.page, 'inputs:inUse'), { timeout: 10_000 }).toEqual([])
  await expect.poll(following).toBe(false)
})

test('Auto framing follows a person across a wide shot on the screens', async () => {
  test.skip(!clip, 'needs FRAMING_CLIP: a clip of a person moving')
  const input = (await settings()).inputs.video[0]
  await invoke(h.page, 'program:showVideoInput', input.id)
  await expect.poll(following, { timeout: 10_000 }).toBe(true)
  // The person walks from left to right and back over 12 s: the shot pans with them.
  const xs: number[] = []
  for (let i = 0; i < 24; i++) {
    const t = await transformOf(screen(), '[data-program-video-input] video')
    if (t) xs.push(t[1])
    // FRAMING_SHOTS: a folder for what the screen showed, to look at by eye.
    if (process.env.FRAMING_SHOTS && i % 3 === 0) await screen()?.screenshot({ path: `${process.env.FRAMING_SHOTS}/screen-${String(i).padStart(2, '0')}.png` })
    await h.page.waitForTimeout(500)
  }
  const spread = Math.max(...xs) - Math.min(...xs)
  console.log(`[180] pan over 12 s: ${xs.map((x) => Math.round(x)).join(' ')}`)
  expect(spread).toBeGreaterThan(100)
  await invoke(h.page, 'program:clearVideoInput')
})
