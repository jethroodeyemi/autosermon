/**
 * The media controls between the program and the tabs.
 *
 * Asked for from the desk, as ProPresenter has them: a video sent from the
 * media dock could only be put up and taken down. Now it can be paused,
 * played, sought, skipped, restarted, looped or not, and given its sound and
 * a volume — and every screen follows, because where the video is lives in
 * the program's state, not in one screen.
 *
 * Driven through the controls, and read off an audience screen's video.
 */
import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, type Harness } from './helpers'
import { findEncoder, installEncoder } from '../../src/main/services/stream/encoder'
import type { MediaAsset, Output, ProgramState } from '../../src/shared/types'

let h: Harness
let screen: Page
let clip: MediaAsset
const SEL = '[data-program-media] video'

const controls = () => h.page.locator('[data-media-transport]')
const button = (name: string) => controls().getByRole('button', { name, exact: true })
const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const onScreen = (): Promise<{ time: number; paused: boolean; muted: boolean; volume: number }> =>
  screen.evaluate((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    return { time: v?.currentTime ?? -1, paused: v?.paused ?? true, muted: v?.muted ?? true, volume: v?.volume ?? -1 }
  }, SEL)

test.beforeAll(async () => {
  test.setTimeout(240_000)
  const cache = join(process.cwd(), '.cache', 'e2e-stream')
  const ffmpeg = process.env.AUTOSERMON_FFMPEG ?? findEncoder(cache) ?? (await installEncoder(cache, () => undefined))
  const file = join(mkdtempSync(join(tmpdir(), 'autosermon-145-')), 'twenty-seconds.mp4')
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
  h = await launch({ env: { AUTOSERMON_FFMPEG: ffmpeg } })
  ;[clip] = await invoke<MediaAsset[]>(h.page, 'media:import', [file])
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  const out = await invoke<Output>(h.page, 'program:addOutput', 'Screen 145', null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(out.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(out.id))!
  await goTo(h.page, 'service')
})

test.afterAll(async () => {
  await h?.close()
})

test('with nothing on the media layer the controls say so and do nothing', async () => {
  await invoke(h.page, 'program:clearMedia')
  await expect(controls()).toBeVisible()
  await expect(controls()).toContainText('No video playing')
  await expect(button('Play')).toBeDisabled()
})

test('a video from the media dock: its name, its time, and Pause and Play on the screens', async () => {
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: true, autoplay: true, muted: true })
  await expect(controls()).toContainText('twenty-seconds')
  await expect(controls().locator('[data-media-time]')).toContainText('/ 0:20')
  await screen.waitForFunction((sel) => {
    const v = document.querySelector(sel) as HTMLVideoElement | null
    return !!v && !v.paused && v.currentTime > 0.5
  }, SEL)

  await button('Pause').click()
  await expect.poll(async () => (await onScreen()).paused).toBe(true)
  const held = (await onScreen()).time
  expect(typeof (await program()).mediaPausedAt).toBe('number')
  await h.page.waitForTimeout(800)
  expect(Math.abs((await onScreen()).time - held)).toBeLessThan(0.3)

  await button('Play').click()
  await expect.poll(async () => (await onScreen()).paused).toBe(false)
  expect((await program()).mediaPausedAt).toBeUndefined()
})

test('the bar and the skip buttons move every screen', async () => {
  await button('Pause').click()
  await expect.poll(async () => (await onScreen()).paused).toBe(true)
  const bar = controls().getByRole('slider', { name: 'Position' })
  await bar.fill('12')
  await bar.dispatchEvent('pointerup')
  await expect.poll(async () => Math.round((await onScreen()).time)).toBe(12)
  await expect(controls().locator('[data-media-time]')).toContainText('0:12')

  await button('Back 10 seconds').click()
  await expect.poll(async () => Math.round((await onScreen()).time)).toBe(2)
  await button('Forward 10 seconds').click()
  await expect.poll(async () => Math.round((await onScreen()).time)).toBe(12)
  await button('Restart').click()
  await expect.poll(async () => (await onScreen()).paused).toBe(false)
  expect((await onScreen()).time).toBeLessThan(3)
})

test('loop, sound and volume reach the screens', async () => {
  await button('Loop').click()
  await expect.poll(async () => (await program()).media?.loop).toBe(false)
  await expect(button('Loop')).toHaveAttribute('aria-pressed', 'false')

  await expect(controls().getByRole('slider', { name: 'Volume' })).toBeDisabled()
  await button('Sound').click()
  await expect.poll(async () => (await onScreen()).muted).toBe(false)
  const volume = controls().getByRole('slider', { name: 'Volume' })
  await volume.fill('40')
  await expect.poll(async () => Math.round((await onScreen()).volume * 100)).toBe(40)
  // The operator's own preview never makes the sound.
  expect(await h.page.evaluate(() => (document.querySelector('[data-rail-host] [data-program-media] video') as HTMLVideoElement | null)?.muted)).toBe(true)

  await button('Clear media').click()
  await expect.poll(async () => (await program()).media).toBeNull()
  await expect(controls()).toContainText('No video playing')
})

test('Play after a pause goes on from where it stopped, and a clip that has ended plays again from the start', async () => {
  await invoke(h.page, 'program:showMedia', { type: 'video', value: '', assetId: clip.id, fit: 'cover', loop: false, autoplay: true, muted: true })
  const time = controls().locator('[data-media-time]')
  await expect(time).toContainText('/ 0:20')
  await button('Pause').click()
  const bar = controls().getByRole('slider', { name: 'Position' })
  await bar.fill('12')
  await bar.dispatchEvent('pointerup')
  await expect(time).toContainText('0:12')
  await h.page.waitForTimeout(1500)

  /*
   * Every time shown from Play on. The time used to be worked out from the
   * moment the pause began, so it went back by the length of the pause for a
   * tick before it caught up.
   */
  await time.evaluate((el) => {
    const seen: string[] = []
    ;(window as unknown as { __times: string[] }).__times = seen
    new MutationObserver(() => seen.push(el.textContent ?? '')).observe(el, { childList: true, characterData: true, subtree: true })
  })
  await button('Play').click()
  await expect.poll(async () => (await onScreen()).paused).toBe(false)
  // Played on from 0:12 exactly, the time shown first changes when it reaches 0:13.
  await expect(time).toContainText(/^0:1[3-9] /, { timeout: 5000 })
  const times = await h.page.evaluate(() => (window as unknown as { __times: string[] }).__times)
  expect(times.length, 'the time did not move after Play').toBeGreaterThan(0)
  for (const t of times) expect(t, `the time went back to ${t} on Play`).toMatch(/^0:1[2-9] /)

  // Run to its end with Loop off, Play starts it again rather than doing nothing.
  await bar.fill('19')
  await bar.dispatchEvent('pointerup')
  await expect(button('Play'), 'the clip ran to its end and the controls still offer Pause').toBeVisible({ timeout: 8000 })
  await expect(time).toContainText('0:20 / 0:20')
  await button('Play').click()
  await expect.poll(async () => (await onScreen()).time, { timeout: 8000 }).toBeLessThan(3)
  await expect.poll(async () => (await onScreen()).paused).toBe(false)
  await expect(button('Pause')).toBeVisible()

  await button('Clear media').click()
  await expect.poll(async () => (await program()).media).toBeNull()
})

test('with the column at its narrowest, no button is cut off at its edge', async () => {
  const { page } = h
  const handle = page.locator('[data-panel-group="service"] > [role="separator"][aria-label="Resize rail panel"]')
  await handle.focus()
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
  await page.getByRole('tab', { name: 'Audio', exact: true }).click()
  const rail = (await page.locator('[data-panel="rail"]').boundingBox())!
  expect(Math.round(rail.width)).toBe(300)
  for (const row of [page.getByRole('toolbar', { name: 'Clear', exact: true }), controls(), page.locator('[data-audio-transport]')]) {
    const parts = await row.locator('button, input').evaluateAll((all) =>
      all.map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, right: Math.floor(el.getBoundingClientRect().right), width: el.clientWidth }))
    )
    expect(parts.length).toBeGreaterThan(5)
    // The column's own margin, on the right as on the left.
    expect(parts.filter((part) => part.right > rail.x + rail.width - 12)).toEqual([])
    // And none of them too small to click or drag.
    expect(parts.filter((part) => part.width < 20)).toEqual([])
  }
})
