/**
 * Video inputs and the audio layer, 12 Oct.
 *
 * - Settings → Inputs: cameras and capture cards (device, resolution, frame
 *   rate, the sound that goes with one, mirror) with a live preview, and the
 *   sound inputs a camera can take its sound from.
 * - The video input layer, beneath the media: the media dock's Video inputs
 *   put a camera there on every screen, the Clear strip and Shift+V take it
 *   down, and Settings → Outputs can leave it off a screen.
 * - A Video input layer in a slide theme, added in the theme editor, shows the
 *   camera live on every slide the screen shows in that theme.
 * - The audio layer, above the messages: the Audio tab plays the media
 *   library's audio files out of this computer, with its transport, and only
 *   from the operator's window — never once per screen.
 *
 * Chromium's fake devices stand in for the camera and the microphone.
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, launch, storeState, type Harness } from './helpers'
import { silentWav } from './audio-fixture'
import type { MediaAsset, Output, ProgramState, ServiceItem, Settings, Theme } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

let h: Harness
let audience: Output
let devices: { video: string; audio: string }
const files = mkdtempSync(join(tmpdir(), 'autosermon-156-'))

type Store = { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }
const store = (fn: string, ...args: unknown[]): Promise<void> =>
  h.page.evaluate(
    ([name, a]) => {
      void (window as unknown as Store).__STORE__.getState()[name as string](...(a as unknown[]))
    },
    [fn, args] as const
  )

const program = (): Promise<ProgramState> => invoke<ProgramState>(h.page, 'program:state')
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const screen = (): Page | undefined => h.app.windows().find((w) => w.url().includes(`projection.html?output=${encodeURIComponent(audience.id)}`))
/** How far the camera's picture has got in a video element: 2 and up is a frame drawn. */
const ready = (page: Page | undefined, selector: string): Promise<number> =>
  page ? page.evaluate((sel) => (document.querySelector(sel) as HTMLVideoElement | null)?.readyState ?? 0, selector).catch(() => 0) : Promise.resolve(0)

test.beforeAll(async () => {
  h = await launch({ fakeAudio: true })
  devices = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    const all = await navigator.mediaDevices.enumerateDevices()
    // The system's Default entry is not a device of its own: the app lists the real ones.
    return { video: all.find((d) => d.kind === 'videoinput')!.label, audio: all.find((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications')!.label }
  })
  // One audience screen, in a window, so nothing covers the operator's.
  const outputs = await invoke<Output[]>(h.page, 'program:outputs')
  audience = outputs.find((o) => o.role !== 'stage')!
  for (const o of outputs) if (o.id !== audience.id) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  audience = await invoke<Output>(h.page, 'program:updateOutput', audience.id, { enabled: true, windowed: true })
})

test.afterAll(async () => {
  await invoke(h?.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

test('Settings → Inputs adds a camera and the sound that goes with it, with a live preview', async () => {
  await store('setSettingsPage', 'inputs')
  await expect(h.page.getByText('No video inputs yet', { exact: true })).toBeVisible()

  await h.page.getByRole('tab', { name: 'Audio', exact: true }).click()
  await h.page.getByRole('button', { name: 'Add audio input', exact: true }).click()
  await expect(h.page.locator('[data-audio-input-row]')).toHaveCount(1)
  await expect.poll(async () => (await settings()).inputs.audio).toEqual([{ id: expect.any(String), name: 'Audio input 1', device: devices.audio }])

  await h.page.getByRole('tab', { name: 'Video', exact: true }).click()
  await h.page.getByRole('button', { name: 'Add video input', exact: true }).click()
  const row = h.page.locator('[data-video-input-row]')
  await expect(row).toHaveCount(1)
  // The preview is the camera itself.
  await expect.poll(() => ready(h.page, '[data-video-input-row] video'), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

  const name = row.getByLabel('Video input name')
  await name.fill('Pulpit camera')
  await name.blur()
  await expect.poll(async () => (await settings()).inputs.video[0]?.name).toBe('Pulpit camera')
  await row.getByLabel('Pulpit camera resolution').selectOption('720')
  await row.getByLabel('Pulpit camera frame rate').selectOption('60')
  await row.getByLabel('Pulpit camera sound').selectOption({ label: 'Sound: Audio input 1' })
  await row.getByLabel('Pulpit camera mirror').click()
  const audioId = (await settings()).inputs.audio[0].id
  await expect
    .poll(async () => (await settings()).inputs.video)
    .toEqual([{ id: expect.any(String), name: 'Pulpit camera', device: devices.video, resolution: '720', frameRate: 60, audioInputId: audioId, mirror: true }])
  // Mirrored as it is previewed.
  await expect(row.locator('video')).toHaveCSS('transform', /matrix\(-1/)

  // Its sound input removed, it goes without.
  await h.page.getByRole('tab', { name: 'Audio', exact: true }).click()
  await h.page.locator('[data-audio-input-row]').getByRole('button', { name: 'Remove' }).click()
  await expect.poll(async () => (await settings()).inputs.video[0]?.audioInputId).toBeNull()
  await store('closeOverlays')
})

test('the media dock’s Video inputs put the camera beneath the media on the screens; the Clear strip and Shift+V take it down', async () => {
  const input = (await settings()).inputs.video[0]
  await goTo(h.page, 'service')
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => Boolean(screen()), { timeout: 15_000 }).toBe(true)

  const dock = h.page.locator('[data-media-dock]:visible')
  // List kept for the shelves: Video inputs is a grid all the same, so Grid and List are off there and the size slider is not.
  await dock.getByRole('button', { name: 'List view', exact: true }).click()
  await dock.locator('[data-shelf-inputs]').click()
  await expect(dock.getByRole('button', { name: 'List view', exact: true })).toBeDisabled()
  await expect(dock.getByRole('button', { name: 'Grid view', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(dock.getByRole('slider', { name: 'Media tile size' })).toBeEnabled()
  const tile = dock.locator(`[data-video-input-tile="${input.id}"]`)
  await expect(tile).toBeVisible()
  await tile.click()
  await expect.poll(async () => (await program()).videoInput?.inputId).toBe(input.id)
  await expect(tile).toHaveAttribute('aria-selected', 'true')
  await expect(tile).toContainText('LIVE')
  // The camera is what is up: the preview draws it, without "Nothing on screen" over it.
  await expect(h.page.locator('[data-program-preview]:visible')).not.toContainText('Nothing on screen')
  await expect.poll(() => ready(screen(), '[data-program-video-input] video'), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)

  // The media layer goes over it: drawn after it, in the same stack.
  await invoke(h.page, 'program:showMedia', { type: 'solid', value: '#123456' })
  await expect.poll(() => screen()!.locator('[data-program-media]').count()).toBe(1)
  const order = await screen()!.evaluate(() => {
    const kids = Array.from(document.querySelector('[data-program-video-input]')!.parentElement!.children)
    return { input: kids.findIndex((k) => k.hasAttribute('data-program-video-input')), media: kids.findIndex((k) => k.hasAttribute('data-program-media')) }
  })
  expect(order.input).toBeGreaterThanOrEqual(0)
  expect(order.media).toBeGreaterThan(order.input)
  await invoke(h.page, 'program:clearMedia')

  const strip = h.page.locator('[role="toolbar"][aria-label="Clear"]:visible')
  const clearInput = strip.locator('button[data-layer="videoInput"]')
  await expect(clearInput).toHaveAttribute('data-up', 'true')
  await clearInput.click()
  await expect.poll(async () => (await program()).videoInput).toBeNull()
  await expect(clearInput).toHaveAttribute('aria-disabled', 'true')
  await expect.poll(() => screen()!.locator('[data-program-video-input]').count()).toBe(0)

  await tile.click()
  await expect.poll(async () => (await program()).videoInput?.inputId).toBe(input.id)
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await h.page.keyboard.press('Shift+V')
  await expect.poll(async () => (await program()).videoInput).toBeNull()

  await dock.locator('[data-bin-sidebar] button:has-text("All media")').click()
  await dock.getByRole('button', { name: 'Grid view', exact: true }).click()
  await expect(dock.getByRole('button', { name: 'Grid view', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('Settings → Outputs can leave the video input layer off a screen', async () => {
  const input = (await settings()).inputs.video[0]
  await invoke(h.page, 'program:showVideoInput', input.id)
  await expect.poll(() => screen()!.locator('[data-program-video-input]').count(), { timeout: 10_000 }).toBe(1)

  await store('setSettingsPage', 'display')
  const box = h.page.locator(`[data-layers-matrix] input[data-layer="videoInput"][data-screen="${audience.id}"]`)
  await expect(box).toBeChecked()
  await box.uncheck()
  await expect.poll(async () => (await program()).outputs.find((o) => o.id === audience.id)?.layers.videoInput).toBe(false)
  await expect.poll(() => screen()!.locator('[data-program-video-input]').count()).toBe(0)
  await box.check()
  await expect.poll(() => screen()!.locator('[data-program-video-input]').count(), { timeout: 10_000 }).toBe(1)
  await store('closeOverlays')
  await invoke(h.page, 'program:clearVideoInput')
})

test('a Video input layer added in the theme editor shows the camera on every slide in that theme', async () => {
  const input = (await settings()).inputs.video[0]
  const base = (await storeState<Theme[]>(h.page, 'themes'))[0]
  const theme = await invoke<Theme>(h.page, 'library:saveTheme', { ...base, id: `theme-156-${Date.now()}`, name: '156 Camera', system: undefined, layers: [] })
  await store('openThemeEditor', theme.id)
  const editor = h.page.locator('[data-screen-label="Slide editor"]')
  await expect(editor).toBeVisible()
  await expect(editor.locator('header')).toContainText('156 Camera')

  await editor.locator('[class*="toolGroup"] button[aria-label="Video input"]').click()
  // The first input is picked for it, and the canvas shows it live.
  await expect(editor.locator('select[aria-label="Video input"]')).toHaveValue(input.id)
  // The editor's canvas: a dock shelf left open on the hidden Presentation page holds a tile of the same input.
  await expect.poll(() => ready(h.page, '[data-screen-label="Slide editor"] [data-video-input] video'), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await editor.getByRole('button', { name: 'Save', exact: true }).click()
  await expect
    .poll(async () => ((await invoke<Record<string, Theme[]>>(h.page, 'library:parts', ['themes'], null)).themes.find((t) => t.id === theme.id)?.layers ?? []).map((l) => [l.kind, (l as { inputId?: string }).inputId]))
    .toEqual([['videoInput', input.id]])
  await store('closeOverlays')

  // The screen in that theme: a slide, with the camera live in it.
  await invoke(h.page, 'program:updateOutput', audience.id, { themeId: theme.id })
  const item = (await storeState<ServiceItem[]>(h.page, 'items')).find((i) => i.slides.length > 0)!
  await invoke(h.page, 'program:show', { type: 'slide', itemId: item.id, slideIndex: 0, slide: item.slides[0] })
  await expect.poll(() => ready(screen(), '[data-video-input] video'), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:updateOutput', audience.id, { themeId: audience.themeId ?? null })
})

test('the Audio tab plays the library’s audio from this computer only, with its transport', async () => {
  // Different lengths: the library keeps one copy of the same file.
  const paths = ['Hymn one.wav', 'Hymn two.wav'].map((name, i) => {
    const path = join(files, name)
    writeFileSync(path, silentWav(20 + i))
    return path
  })
  const added = await invoke<MediaAsset[]>(h.page, 'media:import', paths)
  await store('refreshLibrary', ['media'])
  const [one, two] = added
  await goTo(h.page, 'service')
  const pane = h.page.locator('[data-rail-pane]:visible')
  await pane.getByRole('tab', { name: 'Audio', exact: true }).click()
  await expect(h.page.locator('[data-rail-pane="audio"]:visible')).toBeVisible()
  await expect(pane.locator('[data-audio-track]')).toHaveCount(2)
  // Nothing else in the library is listed: the dock has the pictures and video.
  await expect(pane.locator(`[data-audio-track="${one.id}"]`)).toContainText('Hymn one')

  await pane.locator(`[data-audio-track="${one.id}"]`).click()
  await expect.poll(async () => (await program()).audio).toMatchObject({ assetId: one.id, queue: [one.id, two.id] })
  // It plays here, in the operator's window, and on no screen.
  const player = h.page.locator(`audio[data-audio-layer="${one.id}"]`)
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0), { timeout: 10_000 }).toBe(true)
  expect(await screen()!.locator('audio[data-audio-layer]').count()).toBe(0)
  await expect(pane.locator('[data-audio-now]')).toHaveText('Hymn one')
  await expect(pane.locator('[data-audio-time]')).toContainText('/ 0:20')
  await expect(pane.locator(`[data-audio-track="${one.id}"]`)).toHaveAttribute('data-audio-playing', 'true')

  const transport = pane.locator('[data-audio-transport]')
  await transport.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect.poll(async () => typeof (await program()).audio?.pausedAt).toBe('number')
  await expect.poll(() => player.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true)
  await transport.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => (await program()).audio?.pausedAt).toBeUndefined()

  await transport.getByRole('button', { name: 'Next', exact: true }).click()
  await expect.poll(async () => (await program()).audio?.assetId).toBe(two.id)
  await expect.poll(() => h.page.locator(`audio[data-audio-layer="${two.id}"]`).evaluate((a: HTMLAudioElement) => !a.paused)).toBe(true)

  await transport.getByRole('button', { name: 'Repeat', exact: true }).click()
  await expect.poll(async () => (await program()).audio?.repeat).toBe(true)
  await expect(transport.getByRole('button', { name: 'Repeat', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await transport.getByLabel('Volume').fill('40')
  await expect.poll(async () => (await program()).audio?.volume).toBe(0.4)
  await expect.poll(() => h.page.locator('audio[data-audio-layer]').evaluate((a: HTMLAudioElement) => Math.round(a.volume * 100))).toBe(40)

  // The strip shows the layer up, at the top; Clear and F5 (ProPresenter's Clear Audio) take it down.
  const clearAudio = h.page.locator('[role="toolbar"][aria-label="Clear"]:visible button[data-layer="audio"]')
  await expect(clearAudio).toHaveAttribute('data-up', 'true')
  await pane.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect.poll(async () => (await program()).audio).toBeNull()
  await expect(pane.locator('[data-audio-now]')).toHaveText('Nothing playing')

  await pane.locator(`[data-audio-track="${two.id}"]`).click()
  await expect.poll(async () => (await program()).audio?.assetId).toBe(two.id)
  await h.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await h.page.keyboard.press('F5')
  await expect.poll(async () => (await program()).audio).toBeNull()
  await expect.poll(() => h.page.locator('audio[data-audio-layer]').evaluate((a: HTMLAudioElement) => a.paused)).toBe(true)

  // The filter is a playlist: Next follows what is shown.
  await pane.getByLabel('Filter audio').fill('two')
  await expect(pane.locator('[data-audio-track]')).toHaveCount(1)
  await pane.locator(`[data-audio-track="${two.id}"]`).click()
  await expect.poll(async () => (await program()).audio?.queue).toEqual([two.id])
  await invoke(h.page, 'program:clearAudio')
})
