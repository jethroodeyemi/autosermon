/**
 * The Live page's panel and palettes, every control used.
 *
 * With this computer as the switcher, what is pressed is read back from the
 * switcher and, where it is something to see, off the picture that goes out:
 * a key cut in the camera's own colours, a box with its border, a clip in a
 * media player. With an ATEM the same controls go to the switcher itself.
 *
 * Stand-ins: a clip for the camera (live-kit.ts), Chromium's pretend
 * microphone, and the pretend ATEM Mini Extreme (atem-fake.ts).
 */
import { expect, test, type Locator } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { goTo, invoke, storeState } from './helpers'
import { NO_ACCESS_ON_LINUX, mediaAccess, recordShell, shellCalls } from './settings-kit'
import { LEFT, RIGHT, action, bus, camerasOpen, ffmpeg, key, launchLive, near, palette, press, settings, stream, streamKey, streamWindow, tile, twoCameras, view, type LiveHarness, type Rgb } from './live-kit'
import { EFFECTS, KEY_TYPES, PIP_POSITIONS, SUPER_LAYOUTS, WIPE_PATTERNS, type SwitcherView } from '../../src/shared/switcher'
import type { MediaAsset, Output } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

/** Colours read off a window that is drawing, at points given as parts of its width and height, or of the picture in its corner. */
const colorsIn = (h: LiveHarness, url: string, points: ReadonlyArray<readonly [number, number]>, picture: { width: number; height: number } | null = null): Promise<Rgb[]> =>
  h.app.evaluate(
    async ({ webContents }, { url, picture, at }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes(url))
      if (!wc) return []
      const [w, h] = (await wc.executeJavaScript('[innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]')) as [number, number]
      const image = await wc.capturePage()
      const size = image.getSize()
      const bitmap = image.toBitmap()
      const box = picture ? [picture.width * (size.width / w), picture.height * (size.height / h)] : [size.width, size.height]
      return at.map(([x, y]) => {
        const i = (Math.floor(y * box[1]) * size.width + Math.floor(x * box[0])) * 4
        return [bitmap[i + 2], bitmap[i + 1], bitmap[i]] as [number, number, number]
      })
    },
    { url, picture, at: points.map(([x, y]) => [x, y] as [number, number]) }
  )

type Wanted = readonly [readonly [number, number], Rgb]
/** Waits until a picture has these colours at these points. */
const showsIn = async (read: (points: ReadonlyArray<readonly [number, number]>) => Promise<Rgb[]>, what: string, want: readonly Wanted[]): Promise<void> => {
  let seen: Rgb[] = []
  await expect
    .poll(
      async () => {
        seen = await read(want.map(([at]) => at))
        return seen.length > 0 && want.every(([, c], i) => near(seen[i], c))
      },
      { timeout: 15_000, message: what }
    )
    .toBe(true)
    .catch((err) => {
      throw new Error(`${what}: ${JSON.stringify(seen)} rather than ${JSON.stringify(want.map(([, c]) => c))}\n${String(err)}`)
    })
}

/** What the page and the panel are checked with, whichever switcher it is. */
const tools = (get: () => LiveHarness) => {
  const h = new Proxy({} as LiveHarness, { get: (_t, k) => get()[k as keyof LiveHarness] })
  const button = (scope: Locator, name: string | RegExp): Locator => scope.getByRole('button', { name, exact: true })
  const is = (what: (v: SwitcherView) => unknown, message?: string) => expect.poll(async () => what(await view(h)), { timeout: 10_000, message })
  /** Types a number in a field and leaves it with Enter. */
  const type = async (scope: Locator, name: string, value: string): Promise<void> => {
    const field = scope.getByLabel(name, { exact: true })
    await field.click()
    await field.fill(value)
    await field.press('Enter')
  }
  /** Drags a slider somewhere by setting it, as a hand on it does. */
  const slide = async (scope: Locator, name: string, to: number): Promise<void> => {
    const slider = scope.getByRole('slider', { name, exact: true })
    await slider.fill(String(to))
    await slider.blur()
  }
  const choose = (scope: Locator, name: string, value: string): Promise<unknown> => scope.getByRole('combobox', { name, exact: true }).selectOption(value)
  const flip = (scope: Locator, name: string): Promise<void> => scope.getByRole('switch', { name, exact: true }).click()
  return { h, button, is, type, slide, choose, flip }
}

/* ==================================================== no 3D graphics */

test.describe('automatic switching on a computer with no 3D graphics', () => {
  let h: LiveHarness

  test.afterAll(async () => {
    await h?.close()
  })

  test('the page says people cannot be counted, and movement is still watched', async () => {
    test.setTimeout(120_000)
    /*
     * The person detector uploads every frame through WebGL, even on the CPU.
     * A virtual machine with no graphics card has none (a Mac CI runner is
     * one), and the detector used to stay silent: no count, no reason. Without
     * the software rasteriser this machine is the same.
     */
    h = await launchLive({ args: ['--disable-software-rasterizer'] })
    expect(await h.page.evaluate(() => !!document.createElement('canvas').getContext('webgl2')), 'this machine can still draw WebGL').toBe(false)
    await invoke(h.page, 'program:setupScreens')
    await invoke(h.page, 'settings:patch', { inputs: twoCameras(h), stream: { switcher: 'app', auto: { mode: 'assist', vision: 'offline', lead: 'cam:pulpit' } } })
    await goTo(h.page, 'live')
    const auto = await palette(h.page, 'auto')
    await expect(auto).toContainText('People cannot be counted: this computer has no 3D graphics support', { timeout: 60_000 })
    // Movement needs no graphics card: the camera is there, with no count.
    await expect(auto.locator('[data-signal="cam:pulpit"]')).toBeVisible({ timeout: 20_000 })
    await expect(auto.getByLabel('What each source shows')).toContainText('–')
  })
})

/* ==================================================== this computer */

test.describe('this computer', () => {
  test.setTimeout(120_000)
  let h: LiveHarness
  let files = ''
  const t = tools(() => h)
  const { button, is, type, slide, choose, flip } = t

  /**
   * The program as it goes out, read off the hidden window at points given as
   * parts of its width and height. Nothing is being recorded, so the window
   * draws about once a second: what it should be is waited for.
   */
  const colors = async (points: ReadonlyArray<readonly [number, number]>): Promise<Rgb[]> => {
    await streamWindow(h)
    return colorsIn(h, 'stream.html', points, { width: 1920, height: 1080 })
  }
  /** Waits until the program has these colours at these points. */
  const shows = (what: string, ...want: Wanted[]): Promise<void> => showsIn(colors, what, want)

  test.beforeAll(async () => {
    test.setTimeout(300_000)
    files = mkdtempSync(join(tmpdir(), 'autosermon-e2e-players-'))
    // A second and a half of plain yellow, with a tone, for the media players.
    const made = spawnSync(await ffmpeg(), ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xe0c020:s=640x360:r=30:d=1.5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.5', '-c:v', 'libvpx', '-c:a', 'libopus', '-shortest', join(files, 'Yellow clip.webm')], { encoding: 'utf8' })
    if (made.status !== 0) throw new Error(made.stderr)
    h = await launchLive()
    await invoke(h.page, 'program:setupScreens')
    // A plain green picture beside it.
    const png = await h.page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 640
      c.height = 360
      const g = c.getContext('2d')!
      g.fillStyle = 'rgb(20, 180, 60)'
      g.fillRect(0, 0, 640, 360)
      return c.toDataURL('image/png').split(',')[1]
    })
    writeFileSync(join(files, 'Green picture.png'), Buffer.from(png, 'base64'))
    await invoke(h.page, 'media:import', [join(files, 'Yellow clip.webm'), join(files, 'Green picture.png')])
    await invoke(h.page, 'settings:patch', { inputs: twoCameras(h), stream: { switcher: 'app', inputsAdded: true, resolution: '1080p', auto: { mode: 'off' } } })
    await invoke(h.page, 'macros:save', { id: 'spec130', name: 'Go to bars', color: '#5b8def', icon: '', startup: false, createdAt: 0, updatedAt: 0, actions: [{ id: 'cut', kind: 'switcher', op: 'cut', source: 'bars' }] })
    await goTo(h.page, 'live')
    await camerasOpen(h)
  })

  test.afterAll(async () => {
    await h?.close()
    if (files) rmSync(files, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  test('Settings…, Inputs… and Rules… open their pages, and the mode is chosen here', async () => {
    const back = async (page: string, tab: string): Promise<void> => {
      await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe(page)
      await expect(h.page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true')
      await goTo(h.page, 'live')
    }
    await h.page.locator('[data-stream-status]').getByRole('button', { name: 'Settings…', exact: true }).first().click()
    await back('live', 'Switcher')
    await button(await palette(h.page, 'auto'), 'Rules…').click()
    await back('live', 'Automatic switching')
    await button(await palette(h.page, 'camera'), 'Inputs…').click()
    await back('inputs', 'Video')
    await button(await palette(h.page, 'audio'), 'Inputs…').click()
    await back('inputs', 'Audio')
    await button(await palette(h.page, 'recording'), 'Settings…').click()
    await back('live', 'Recording')
    await button(await palette(h.page, 'streaming'), 'Settings…').click()
    await back('live', 'Streaming')

    const auto = await palette(h.page, 'auto')
    for (const [label, mode] of [['Assist', 'assist'], ['Auto', 'auto'], ['Off', 'off']] as const) {
      await auto.getByRole('tab', { name: label, exact: true }).click()
      await expect.poll(async () => (await settings(h)).stream.auto.mode, label).toBe(mode)
      expect((await stream(h)).auto.mode).toBe(mode)
    }
    // The palettes left open are open when the page is come back to, and one closed stays closed.
    const head = h.page.locator('[data-palette="camera"] button[aria-expanded]').first()
    await expect(head).toHaveAttribute('aria-expanded', 'true')
    await head.click()
    await goTo(h.page, 'service')
    await goTo(h.page, 'live')
    await expect(head).toHaveAttribute('aria-expanded', 'false')
    await expect(h.page.locator('[data-palette="audio"] button[aria-expanded]').first()).toHaveAttribute('aria-expanded', 'true')
  })

  test('a camera the system blocks is said at the top, Allow… asks for it, and the line goes once it is allowed', async () => {
    test.skip(process.platform === 'linux', NO_ACCESS_ON_LINUX)
    const notice = h.page.getByRole('status').filter({ hasText: 'Camera access is off' })
    // Read again whenever the window comes to the front, as it does from the system's settings.
    const front = (): Promise<unknown> => h.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(notice).toHaveCount(0)
    await recordShell(h)
    await mediaAccess(h, 'denied')
    await front()
    await expect(notice).toBeVisible()
    if (process.platform === 'win32') {
      await notice.getByRole('button', { name: 'Allow…', exact: true }).click()
      await expect.poll(async () => (await shellCalls(h)).external).toEqual(['ms-settings:privacy-webcam'])
      await expect(notice).toBeVisible()
      // What it says of it is in the palettes' column: over the panel it would lie on Auto, FTB and the fader bar.
      const said = h.page.locator('[data-toast-stack] [role="status"]').filter({ hasText: 'Windows privacy settings' })
      await expect(said).toBeVisible()
      const [at, column] = [(await said.boundingBox())!, (await h.page.locator('[data-palettes]').boundingBox())!]
      expect(at.x).toBeGreaterThanOrEqual(column.x)
    }
    await mediaAccess(h, 'granted')
    await front()
    await expect(notice).toHaveCount(0)
  })

  test('every effect and every duration has a key, and the fader bar runs the transition by hand', async () => {
    const transition = await palette(h.page, 'transition')
    for (const e of EFFECTS) {
      const k = h.page.locator(`[data-effect="${e.id}"]`)
      await k.click()
      await is((v) => v.transition.style, e.label).toBe(e.style)
      if (e.pattern) await is((v) => v.transition.wipe.pattern, e.label).toBe(e.pattern)
      if (e.move) await is((v) => v.transition.dve?.move, e.label).toBe(e.move)
      await expect(k, e.label).toHaveAttribute('aria-pressed', 'true')
      await expect(h.page.locator('[data-effect][aria-pressed="true"]'), e.label).toHaveCount(1)
    }
    await transition.getByRole('tab', { name: 'Mix', exact: true }).click()
    await is((v) => v.transition.style).toBe('mix')
    for (const [name, ms] of [['0.5 seconds', 500], ['1 second', 1000], ['1.5 seconds', 1500], ['2 seconds', 2000]] as const) {
      await key(h.page, 'Duration', name).click()
      await is((v) => v.transition.rateMs, name).toBe(ms)
      await expect(key(h.page, 'Duration', name)).toHaveAttribute('aria-pressed', 'true')
    }
    // Typed, it is taken when Enter is pressed or the field is left, not at every digit.
    const rate = transition.getByLabel('Transition rate', { exact: true })
    await rate.click()
    await rate.fill('0.7')
    await h.page.waitForTimeout(300)
    expect((await view(h)).transition.rateMs, 'a half-typed rate was taken').toBe(2000)
    await rate.press('Enter')
    await is((v) => v.transition.rateMs).toBe(700)
    await expect(h.page.getByRole('group', { name: 'Duration' }).locator('[aria-pressed="true"]')).toHaveCount(0)
    // Past the longest there is, it is the longest.
    await type(transition, 'Transition rate', '99')
    await is((v) => v.transition.rateMs).toBe(10_000)
    await type(transition, 'Transition rate', '0.5')

    await press(h, { kind: 'program', source: 'cam:pulpit' })
    await press(h, { kind: 'preview', source: 'bars' })
    await is((v) => v.preview).toBe('bars')
    const fader = h.page.getByRole('slider', { name: 'Fader bar' })
    // On a narrow screen the panel is scrolled sideways to it.
    await fader.scrollIntoViewIfNeeded()
    const box = (await fader.boundingBox())!
    await h.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await h.page.mouse.down()
    await h.page.mouse.up()
    await is((v) => v.transition.position).toBeGreaterThan(0.3)
    expect((await view(h)).transition.position).toBeLessThan(0.7)
    // Halfway through a mix, both are on air: neither the camera's colour nor the bars' white.
    await is((v) => v.transition.active).toBe(true)
    await expect(tile(h.page, 'cam:pulpit')).toHaveClass(/onProgram/)
    // Taken to its end, the sources have changed places and the bar is home.
    await fader.focus()
    await h.page.keyboard.press('End')
    await is((v) => v.program).toBe('bars')
    await is((v) => v.transition.position).toBe(0)
    await expect(fader, 'the bar stayed where the key left it').toHaveValue('0')
    expect((await view(h)).preview).toBe('cam:pulpit')
  })

  test('what goes with the next transition, its preview, and what each style is set to', async () => {
    const transition = await palette(h.page, 'transition')
    await button(transition, 'Key 1').click()
    await is((v) => v.transition.next.keys[0]).toBe(true)
    await button(transition, 'Background').click()
    await is((v) => v.transition.next.background).toBe(false)
    // Something always goes: the last of them stays.
    await button(transition, 'Key 1').click()
    await h.page.waitForTimeout(300)
    expect((await view(h)).transition.next).toMatchObject({ background: false, keys: [true, false] })
    await button(transition, 'Background').click()
    await button(transition, 'Key 1').click()
    await is((v) => v.transition.next).toMatchObject({ background: true, keys: [false, false] })

    // Previewed, a transition runs on Preview alone and leaves Program where it is.
    await press(h, { kind: 'program', source: 'cam:pulpit' })
    await press(h, { kind: 'preview', source: 'cam:choir' })
    await type(transition, 'Transition rate', '0.3')
    await flip(transition, 'Preview transition')
    await is((v) => v.transition.preview).toBe(true)
    await action(h.page, 'auto').click()
    await is((v) => v.transition.active).toBe(true)
    await is((v) => v.transition.active).toBe(false)
    expect(await view(h)).toMatchObject({ program: 'cam:pulpit', preview: 'cam:choir' })
    if ((await view(h)).transition.preview) await flip(transition, 'Preview transition')
    await is((v) => v.transition.preview).toBe(false)

    await transition.getByRole('tab', { name: 'Dip', exact: true }).click()
    await choose(transition, 'Dip source', 'color:1')
    await is((v) => v.transition.dip).toBe('color:1')

    await transition.getByRole('tab', { name: 'Wipe', exact: true }).click()
    const patterns = transition.getByRole('group', { name: 'Wipe pattern', exact: true })
    await expect(patterns.getByRole('button')).toHaveCount(WIPE_PATTERNS.length)
    const iris = WIPE_PATTERNS.find((p) => p.id === 'circle')!
    await button(patterns, iris.label).click()
    await is((v) => v.transition.wipe.pattern).toBe('circle')
    await slide(transition, 'Wipe softness', 0.2)
    await slide(transition, 'Wipe border', 0.02)
    await choose(transition, 'Wipe border source', 'color:2')
    await slide(transition, 'Wipe position X', 0.25)
    await slide(transition, 'Wipe position Y', 0.75)
    await flip(transition, 'Wipe reverse')
    await flip(transition, 'Wipe flip flop')
    await is((v) => v.transition.wipe).toMatchObject({ pattern: 'circle', softness: 0.2, border: 0.02, borderSource: 'color:2', x: 0.25, y: 0.75, reverse: true, flipFlop: true })
    // A double-click on a slider puts it back.
    await transition.getByRole('slider', { name: 'Wipe position X', exact: true }).dblclick()
    await is((v) => v.transition.wipe.x).toBe(0.5)
    await flip(transition, 'Wipe reverse')
    await flip(transition, 'Wipe flip flop')

    await transition.getByRole('tab', { name: 'DVE', exact: true }).click()
    await button(transition.getByRole('group', { name: 'DVE move', exact: true }), 'Squeeze left').click()
    await flip(transition, 'DVE reverse')
    await flip(transition, 'DVE flip flop')
    await is((v) => v.transition.dve).toMatchObject({ move: 'squeezeLeft', reverse: true, flipFlop: true })
    await flip(transition, 'DVE reverse')
    await flip(transition, 'DVE flip flop')

    await transition.getByRole('tab', { name: 'Sting', exact: true }).click()
    await choose(transition, 'Sting player', '1')
    await type(transition, 'Clip duration', '1.2')
    await type(transition, 'Trigger point', '0.6')
    await type(transition, 'Mix rate', '0.2')
    await is((v) => v.transition.sting).toMatchObject({ player: 1, durationMs: 1200, triggerMs: 600, mixMs: 200 })
    await transition.getByRole('tab', { name: 'Mix', exact: true }).click()
    await type(transition, 'Fade to black rate', '0.4')
    await is((v) => v.fade.rateMs).toBe(400)
  })

  test('a key: its palette when it has no fill, then cut by brightness, by colour, by a pattern, and as a box', async () => {
    await press(h, { kind: 'program', source: 'cam:pulpit' })
    await shows('the camera alone', [[0.05, 0.1], LEFT], [[0.95, 0.1], RIGHT])
    await expect(h.page.locator('[data-palette="key1"] button[aria-expanded]').first()).toHaveAttribute('aria-expanded', 'false')
    await key(h.page, 'Key 1', 'Key 1 On').click()
    const k1 = h.page.locator('[data-palette="key1"]')
    await expect(k1.locator('button[aria-expanded]').first()).toHaveAttribute('aria-expanded', 'true')
    expect((await view(h)).keys[0].onAir).toBe(false)
    await expect(button(k1, 'Key 1 on air')).toBeDisabled()

    // By a pattern: the bars inside a circle in the middle.
    await k1.getByRole('tab', { name: 'Pattern', exact: true }).click()
    await choose(k1, 'Key 1 fill source', 'color:1')
    await press(h, { kind: 'color', color: 0, value: '#e8e8e8' })
    await button(k1.getByRole('group', { name: 'Key 1 pattern', exact: true }), WIPE_PATTERNS.find((p) => p.id === 'circle')!.label).click()
    await slide(k1, 'Key 1 size', 0.5)
    await button(k1, 'Key 1 on air').click()
    await is((v) => v.keys[0].onAir).toBe(true)
    await expect(key(h.page, 'Key 1', 'Key 1 On')).toHaveAttribute('aria-pressed', 'true')
    await shows('a circle of the colour over the camera', [[0.5, 0.35], [232, 232, 232]], [[0.05, 0.1], LEFT], [[0.95, 0.9], RIGHT])
    await flip(k1, 'Key 1 invert')
    await shows('the camera in the circle, the colour round it', [[0.4, 0.35], LEFT], [[0.05, 0.1], [232, 232, 232]])
    await flip(k1, 'Key 1 invert')

    // By colour: the choir's camera over bars, its left half's colour cut out.
    await choose(k1, 'Key 1 fill source', 'cam:choir')
    await k1.getByRole('tab', { name: 'Chroma', exact: true }).click()
    const colour = k1.getByTitle('Key 1 color', { exact: true }).last()
    await colour.fill('#1496aa')
    await colour.press('Enter')
    await is((v) => v.keys[0].chroma.color.toLowerCase()).toBe('#1496aa')
    await press(h, { kind: 'color', color: 1, value: '#e0e020' })
    await press(h, { kind: 'program', source: 'color:2' })
    // The choir's picture is turned round, so the colour that goes is on the left.
    await shows('the colour behind where the key colour was', [[0.1, 0.1], [224, 224, 32]], [[0.9, 0.1], LEFT])
    for (const [name, field] of [['foreground', 'foreground'], ['background', 'background'], ['key edge', 'edge'], ['spill', 'spill'], ['flare', 'flare']] as const) {
      await slide(k1, `Key 1 ${name}`, 0.3)
      await is((v) => v.keys[0].chroma[field], name).toBeCloseTo(0.3, 2)
    }

    // By brightness: white stays, black goes.
    await k1.getByRole('tab', { name: 'Luma', exact: true }).click()
    await choose(k1, 'Key 1 fill source', 'bars')
    await slide(k1, 'Key 1 clip', 0.4)
    await slide(k1, 'Key 1 gain', 0.9)
    await is((v) => v.keys[0].luma).toMatchObject({ clip: 0.4, gain: 0.9 })
    await flip(k1, 'Key 1 invert')
    await is((v) => v.keys[0].luma.invert).toBe(true)
    await flip(k1, 'Key 1 invert')
    await flip(k1, 'Key 1 pre-multiplied')
    await is((v) => v.keys[0].luma.preMultiplied).toBe(true)
    await expect(k1.getByRole('slider', { name: 'Key 1 clip', exact: true })).toHaveCount(0)
    await flip(k1, 'Key 1 pre-multiplied')
    // One camera cut by the other's picture.
    await choose(k1, 'Key 1 fill source', 'cam:choir')
    await choose(k1, 'Key 1 key source', 'cam:pulpit')
    await is((v) => v.keys[0].key).toBe('cam:pulpit')
    await choose(k1, 'Key 1 key source', '')
    await is((v) => v.keys[0].key).toBeNull()

    // As a box, with a border, cropped.
    await k1.getByRole('tab', { name: 'DVE', exact: true }).click()
    await press(h, { kind: 'program', source: 'black' })
    await button(k1.getByRole('group', { name: 'Key 1 position', exact: true }), 'Bottom right').click()
    await is((v) => v.keys[0].type).toBe('dve')
    const at = PIP_POSITIONS.find((p) => p.label === 'Bottom right')!.place
    await is((v) => v.keys[0].dve).toMatchObject({ ...at })
    await expect(key(h.page, 'Picture in picture', 'Bottom right')).toHaveAttribute('aria-pressed', 'true')
    await shows('a small camera at the bottom right', [[0.1, 0.1], BLACK], [[at.x + at.size * 0.3, at.y - at.size * 0.35], LEFT])
    await flip(k1, 'Key 1 border')
    await slide(k1, 'Key 1 border width', 0.02)
    const edge = k1.getByTitle('Key 1 border color', { exact: true }).last()
    await edge.fill('#ffffff')
    await edge.press('Enter')
    await is((v) => v.keys[0].dve.border).toMatchObject({ on: true, width: 0.02 })
    await shows('its border', [[at.x, at.y - at.size / 2 - 0.018], WHITE])
    await slide(k1, 'Key 1 crop left', 0.25)
    await is((v) => v.keys[0].dve.crop.left).toBe(0.25)
    await slide(k1, 'Key 1 crop left', 0)
    await flip(k1, 'Key 1 border')

    // The panel's Off takes it off, and picture in picture puts it back.
    await key(h.page, 'Key 1', 'Key 1 Off').click()
    await is((v) => v.keys[0].onAir).toBe(false)
    await button(h.page.getByRole('group', { name: 'Picture in picture', exact: true }), 'Picture in picture on').click()
    await is((v) => v.keys[0].onAir).toBe(true)
    for (const p of PIP_POSITIONS) {
      await key(h.page, 'Picture in picture', p.label).click()
      await is((v) => ({ x: v.keys[0].dve.x, y: v.keys[0].dve.y, size: v.keys[0].dve.size }), p.label).toEqual({ x: p.place.x, y: p.place.y, size: p.place.size })
    }
    await button(h.page.getByRole('group', { name: 'Picture in picture', exact: true }), 'Picture in picture off').click()
    await is((v) => v.keys[0].onAir).toBe(false)
  })

  test('a downstream key: tied, on air, on Auto with its own rate; and Select bus fills everything there is', async () => {
    const dsk = await palette(h.page, 'dsk1')
    await expect(button(dsk, 'DSK 1 tie')).toBeDisabled()
    await choose(dsk, 'DSK 1 fill source', 'color:1')
    await is((v) => v.dsks[0].fill).toBe('color:1')
    await press(h, { kind: 'program', source: 'black' })
    await key(h.page, 'DSK 1', 'DSK 1 On').click()
    await is((v) => v.dsks[0].onAir).toBe(true)
    await shows('the key over black', [[0.5, 0.5], [232, 232, 232]])
    await key(h.page, 'DSK 1', 'DSK 1 Off').click()
    await is((v) => v.dsks[0].onAir).toBe(false)
    await type(dsk, 'DSK 1 rate', '0.4')
    await is((v) => v.dsks[0].rateMs).toBe(400)
    await button(dsk, 'DSK 1 auto').click()
    await is((v) => v.dsks[0].onAir).toBe(true)
    await is((v) => v.dsks[0].active).toBe(false)
    await button(dsk, 'DSK 1 on air').click()
    await is((v) => v.dsks[0].onAir).toBe(false)
    // Tied, it goes with the next transition.
    await button(dsk, 'DSK 1 tie').click()
    await is((v) => v.dsks[0].tie).toBe(true)
    await press(h, { kind: 'preview', source: 'cam:pulpit' })
    await action(h.page, 'auto').click()
    await is((v) => v.dsks[0].onAir).toBe(true)
    await is((v) => v.program).toBe('cam:pulpit')
    await press(h, { kind: 'dskOnAir', dsk: 0, on: false })
    if ((await view(h)).dsks[0].tie) await button(dsk, 'DSK 1 tie').click()

    // Select bus: what is chosen on the second row is filled from the first.
    const destination = (id: string): Locator => h.page.locator(`[data-destination="${id}"]`)
    const pick = (source: string): Locator => h.page.locator(`[data-pick="${source}"]`)
    const seen = await h.page.locator('[data-destination]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.destination))
    expect(seen).toEqual([...[1, 2].flatMap((n) => KEY_TYPES.map((k) => `key${n}:${k.id}`)), 'dsk1', 'dsk2', 'dip', 'wipe', 'sting'])
    for (const [id, source, read] of [
      ['key1:luma', 'bars', (v: SwitcherView) => [v.keys[0].type, v.keys[0].fill]],
      ['key1:chroma', 'cam:pulpit', (v: SwitcherView) => [v.keys[0].type, v.keys[0].fill]],
      ['key2:dve', 'cam:choir', (v: SwitcherView) => [v.keys[1].type, v.keys[1].fill]],
      ['key2:pattern', 'color:2', (v: SwitcherView) => [v.keys[1].type, v.keys[1].fill]],
      ['dsk2', 'media:1', (v: SwitcherView) => ['', v.dsks[1].fill]],
      ['dip', 'color:2', (v: SwitcherView) => ['', v.transition.dip]],
      ['wipe', 'color:1', (v: SwitcherView) => ['', v.transition.wipe.borderSource]],
      ['sting', 'media:1', (v: SwitcherView) => ['', v.players[v.transition.sting!.player].source]]
    ] as const) {
      await destination(id).click()
      await expect(destination(id)).toHaveAttribute('aria-pressed', 'true')
      await pick(source).click()
      await is(read, id).toEqual([id.includes(':') ? id.split(':')[1] : '', source])
      await expect(pick(source), id).toHaveAttribute('aria-pressed', 'true')
      // Pressed again, the destination is let go.
      await destination(id).click()
      await expect(destination(id)).toHaveAttribute('aria-pressed', 'false')
    }
    await expect(pick('bars'), 'a source with nowhere to go').toBeDisabled()
  })

  test('the super source: its layouts, its boxes, a background and a border', async () => {
    const s = await palette(h.page, 'super')
    await press(h, { kind: 'program', source: 'super' })
    for (const l of SUPER_LAYOUTS) {
      await button(s.getByRole('group', { name: 'Layout', exact: true }), l.label).click()
      await is((v) => v.super!.boxes.filter((b) => b.on).length, l.label).toBeGreaterThanOrEqual(2)
    }
    await button(s.getByRole('group', { name: 'Layout', exact: true }), 'Side by side').click()
    await s.getByRole('tab', { name: 'Box 1', exact: true }).click()
    await choose(s, 'Box 1 source', 'cam:pulpit')
    await s.getByRole('tab', { name: 'Box 2', exact: true }).click()
    await choose(s, 'Box 2 source', 'color:1')
    await choose(s, 'Super source background', 'color:2')
    await is((v) => [v.super!.boxes[0].source, v.super!.boxes[1].source, v.super!.background]).toEqual(['cam:pulpit', 'color:1', 'color:2'])
    const boxes = (await view(h)).super!.boxes
    await shows(
      'two boxes on a colour',
      [[boxes[0].x - boxes[0].size * 0.4, boxes[0].y - boxes[0].size * 0.4], LEFT],
      [[boxes[1].x, boxes[1].y], [232, 232, 232]],
      [[0.5, 0.05], [224, 224, 32]]
    )
    await slide(s, 'Box 2 position X', 0.3)
    await slide(s, 'Box 2 size', 0.2)
    await is((v) => v.super!.boxes[1]).toMatchObject({ x: 0.3, size: 0.2 })
    await flip(s, 'Box 2 show')
    await is((v) => v.super!.boxes[1].on).toBe(false)
    await flip(s, 'Super source border')
    await is((v) => v.super!.border.on).toBe(true)
  })

  test('the media players: a picture, and a clip that plays, pauses, starts again and loops', async () => {
    const players = await palette(h.page, 'players')
    const media = await invoke<MediaAsset[]>(h.page, 'media:list')
    const clip = media.find((m) => m.name.startsWith('Yellow clip'))!
    const picture = media.find((m) => m.name.startsWith('Green picture'))!
    const put = async (player: number, id: string): Promise<void> => {
      await players.getByRole('combobox', { name: `Media player ${player} media`, exact: true }).click()
      await h.page.locator(`[role=option][data-value="${id}"]`).click()
    }
    await put(1, picture.id)
    await is((v) => v.players[0].media?.id).toBe(picture.id)
    await press(h, { kind: 'program', source: 'media:1' })
    await shows('the picture', [[0.5, 0.5], [20, 180, 60]])
    // A picture has nothing to play.
    await expect(players.getByRole('switch', { name: 'Media player 1 loop', exact: true })).toHaveCount(0)

    await put(2, clip.id)
    await is((v) => ({ id: v.players[1].media?.id, clip: v.players[1].clip })).toEqual({ id: clip.id, clip: true })
    await press(h, { kind: 'program', source: 'media:2' })
    await shows('the clip', [[0.5, 0.5], [224, 192, 32]])
    const loop = players.getByRole('switch', { name: 'Media player 2 loop', exact: true })
    if ((await loop.getAttribute('aria-checked')) !== 'true') await loop.click()
    await is((v) => v.players[1].loop).toBe(true)
    if (!(await view(h)).players[1].playing) await button(players, 'Play').click()
    await is((v) => v.players[1].playing).toBe(true)
    // It is a second and a half long: past its end it is still going round.
    await h.page.waitForTimeout(2200)
    expect((await view(h)).players[1].playing).toBe(true)
    await button(players, 'Pause').click()
    await is((v) => v.players[1].playing).toBe(false)
    // Stopped, Restart waits on its first frame; Play goes on from there.
    await button(players, 'Restart').click()
    await h.page.waitForTimeout(300)
    expect((await view(h)).players[1].playing).toBe(false)
    await button(players, 'Play').click()
    await is((v) => v.players[1].playing).toBe(true)
    // Not looped, it ends and is stopped.
    await loop.click()
    await is((v) => v.players[1].loop).toBe(false)
    await button(players, 'Restart').click()
    await is((v) => v.players[1].playing).toBe(false)
    // Its sound is a channel of the mixer.
    await expect((await palette(h.page, 'audio')).locator('[data-audio="media:2"]')).toBeVisible()
    // Taken out again, the player is empty.
    await put(1, '')
    await is((v) => v.players[0].media).toBeNull()
  })

  test('the colors, and a camera’s picture', async () => {
    const colorsAt = await palette(h.page, 'colors')
    const field = colorsAt.getByTitle('Color 1', { exact: true }).last()
    await field.fill('#3060c0')
    await field.press('Enter')
    await is((v) => v.colors[0].color.toLowerCase()).toBe('#3060c0')
    await press(h, { kind: 'program', source: 'color:1' })
    await shows('the colour', [[0.5, 0.5], [48, 96, 192]])

    await press(h, { kind: 'program', source: 'cam:pulpit' })
    const camera = await palette(h.page, 'camera')
    await choose(camera, 'Camera', 'cam:pulpit')
    // Black pulled right down darkens the picture; Reset puts it back.
    const levels = await camera.getByRole('slider').evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')))
    expect(levels).toContain('Pulpit gain')
    expect(levels).toContain('Pulpit black level')
    await slide(camera, 'Pulpit gain', 0)
    await expect.poll(async () => (await colors([[0.95, 0.1]]))[0][2], { timeout: 15_000, message: 'the gain did not darken the picture' }).toBeLessThan(RIGHT[2] - 40)
    await button(camera, 'Reset').click()
    await shows('the camera as it was', [[0.95, 0.1], RIGHT])
    // The keys over the camera's input: one of its controls, then up and down.
    const column = h.page.getByRole('group', { name: 'Pulpit camera', exact: true })
    await column.getByRole('button', { name: 'Pulpit gain', exact: true }).click()
    const before = (await view(h)).cameras['cam:pulpit'].find((c) => c.id === 'gain')!.value
    await column.getByRole('button', { name: 'Pulpit up', exact: true }).click()
    await is((v) => v.cameras['cam:pulpit'].find((c) => c.id === 'gain')!.value).toBeGreaterThan(before)
    await button(camera, 'Reset').click()
    await is((v) => v.cameras['cam:pulpit'].find((c) => c.id === 'gain')!.value).toBeCloseTo(before, 2)
  })

  test('the audio mixer: On, AFV and Off, levels and delay, the master and the headphones', async () => {
    const audio = await palette(h.page, 'audio')
    const strip = audio.locator('[data-audio="mic1"]')
    await expect(strip).toContainText('Pulpit mic')
    const channel = (v: SwitcherView) => v.audio!.channels.find((c) => c.id === 'mic1')!
    for (const [label, mix] of [['Off', 'off'], ['On', 'on']] as const) {
      await strip.getByRole('tab', { name: label, exact: true }).click()
      await is((v) => channel(v).mix, label).toBe(mix)
    }
    // A microphone that belongs to no camera has no video to follow.
    await expect(strip.getByRole('tab', { name: 'AFV', exact: true })).toHaveCount(0)
    await slide(strip, 'Pulpit mic level', -12)
    await is((v) => channel(v).gainDb).toBe(-12)
    await expect(strip).toContainText('-12.0')
    await strip.getByRole('slider', { name: 'Pulpit mic level', exact: true }).dblclick()
    await is((v) => channel(v).gainDb).toBe(0)
    await type(strip, 'Pulpit mic delay', '120')
    await is((v) => channel(v).delayMs).toBe(120)
    // The pretend microphone beeps: its meter moves, and the master's with it.
    const meter = (id: string): Promise<number> =>
      h.page.locator(`[data-palette="audio"] [data-meter="${id}"]`).evaluate((e) => Number.parseFloat(getComputedStyle(e).getPropertyValue('--left')) || 0)
    let loudest = { mic1: 0, master: 0 }
    await expect
      .poll(
        async () => {
          loudest = { mic1: Math.max(loudest.mic1, await meter('mic1')), master: Math.max(loudest.master, await meter('master')) }
          return loudest.mic1 > 0 && loudest.master > 0
        },
        { timeout: 20_000, intervals: [50], message: 'the meters never moved' }
      )
      .toBe(true)

    await slide(audio, 'Master level', -6)
    await is((v) => v.audio!.masterDb).toBe(-6)
    await audio.getByRole('slider', { name: 'Master level', exact: true }).dblclick()
    await is((v) => v.audio!.masterDb).toBe(0)
    await flip(audio, 'Headphones')
    await is((v) => v.audio!.headphones!.on).toBe(true)
    await slide(audio, 'Headphones level', -20)
    await is((v) => v.audio!.headphones!.gainDb).toBe(-20)
    await expect(audio.getByRole('combobox', { name: 'Headphones output', exact: true })).toHaveValue('')

    // The panel's keys for the same: the microphone and the headphones, then a camera's own sound.
    // On a panel under 960 px wide, as GitHub's Windows and Mac screens make it, the headphones are in the palette alone.
    const phonesOff = key(h.page, 'Phones', 'Off')
    if (await phonesOff.isVisible()) await phonesOff.click()
    else await flip(audio, 'Headphones')
    await is((v) => v.audio!.headphones!.on).toBe(false)
    await key(h.page, 'Mic 1', 'Pulpit mic quieter').click()
    await is((v) => channel(v).gainDb).toBe(-1)
    await key(h.page, 'Mic 1', 'Pulpit mic louder').click()
    await is((v) => channel(v).gainDb).toBe(0)
    await key(h.page, 'Mic 1', 'Off').click()
    await is((v) => channel(v).mix).toBe('off')
    await key(h.page, 'Mic 1', 'On').click()
    await is((v) => channel(v).mix).toBe('on')
    // Given to a camera, it is that input's sound, and can follow its video.
    await invoke(h.page, 'settings:patch', { inputs: { video: (twoCameras(h).video as Array<Record<string, unknown>>).map((v) => (v.id === 'pulpit' ? { ...v, audioInputId: 'mic1' } : v)) } })
    const column = h.page.getByRole('group', { name: 'Pulpit audio', exact: true })
    for (const [label, mix] of [['AFV', 'afv'], ['Off', 'off'], ['On', 'on']] as const) {
      await column.getByRole('button', { name: label, exact: true }).click()
      await is((v) => v.audio!.channels.find((c) => c.source === 'cam:pulpit')?.mix, label).toBe(mix)
    }
  })

  test('a macro runs from the panel and from its palette', async () => {
    await press(h, { kind: 'program', source: 'cam:pulpit' })
    const first = h.page.locator('[data-macro]').first()
    await expect(first).toHaveAttribute('title', 'Go to bars')
    await first.click()
    await is((v) => v.program).toBe('bars')
    await press(h, { kind: 'program', source: 'cam:pulpit' })
    await button(await palette(h.page, 'macros'), 'Go to bars').click()
    await is((v) => v.program).toBe('bars')
    // Macros here are the app's own: they are recorded in none.
    await expect(h.page.getByRole('button', { name: 'Record macro…' })).toHaveCount(0)
  })

  test('the preview monitor cuts what is on it to air, and Fade to black goes down and comes back', async () => {
    await press(h, { kind: 'program', source: 'bars' })
    await press(h, { kind: 'preview', source: 'cam:pulpit' })
    await h.page.locator('[data-monitor="preview"]').dblclick()
    await is((v) => v.program).toBe('cam:pulpit')
    await action(h.page, 'ftb').click()
    await is((v) => v.fade.black).toBe(true)
    await expect(action(h.page, 'ftb')).toHaveAttribute('aria-pressed', 'true')
    await shows('black', [[0.05, 0.1], BLACK], [[0.95, 0.1], BLACK])
    await action(h.page, 'ftb').click()
    await is((v) => v.fade.black).toBe(false)
    await shows('the camera again', [[0.05, 0.1], LEFT])
  })

  test('Video out: a screen made Live in Settings shows what its key says, and the program as it changes', async () => {
    const group = h.page.getByRole('group', { name: 'Video out', exact: true })
    const outputs = await palette(h.page, 'outputs')
    await expect(outputs).toContainText('No Live screens')
    for (const k of await group.locator('[data-out]').all()) await expect(k).toBeDisabled()

    const add = (name: string): Promise<Output> => invoke<Output>(h.page, 'program:addOutput', name, null, { windowed: true, size: { width: 1280, height: 720 } })
    const lobby = await add('Lobby TV')
    await button(outputs, 'Settings…').click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('display')
    const card = h.page.locator(`[data-output="${lobby.id}"]`).last()
    await expect(card.getByLabel('Lobby TV background', { exact: true })).toBeVisible()
    await card.getByRole('tab', { name: 'Live', exact: true }).click()
    const source = card.locator('select[title="Source"]')
    await expect(source).toHaveValue('program')
    await expect(card.getByLabel('Lobby TV background', { exact: true })).toHaveCount(0)
    await source.selectOption('preview')
    await expect.poll(async () => (await view(h)).outs).toEqual([{ id: lobby.id, name: 'Lobby TV', source: 'preview' }])
    // No look sets it: a dash for every layer, as a stage screen has.
    await expect(h.page.locator('td[title="Live screen"]').first()).toBeVisible()

    await goTo(h.page, 'live')
    await press(h, { kind: 'program', source: 'cam:pulpit' })
    await press(h, { kind: 'preview', source: 'bars' })
    await invoke(h.page, 'program:setLive', true)
    const screen = (what: string, ...want: Wanted[]): Promise<void> => showsIn((points) => colorsIn(h, lobby.id, points), what, want)
    await screen('what is on Preview', [[0.05, 0.1], [191, 191, 191]], [[0.95, 0.1], [0, 0, 191]])

    const out = (id: string): Locator => group.locator(`[data-out="${id}"]`)
    await expect(out('preview')).toHaveAttribute('aria-pressed', 'true')
    await out('program').click()
    await expect(out('program')).toHaveAttribute('aria-pressed', 'true')
    await screen('the program', [[0.05, 0.1], LEFT], [[0.95, 0.1], RIGHT])
    await action(h.page, 'cut').click()
    await screen('the program after a cut', [[0.05, 0.1], [191, 191, 191]])
    await out('cam:choir').click()
    await screen('the choir’s camera, turned round', [[0.05, 0.1], RIGHT], [[0.95, 0.1], LEFT])
    // It opens the cameras it shows and no others.
    const window = h.app.windows().find((w) => w.url().includes(lobby.id))!
    await expect(window.locator('video')).toHaveCount(1)
    await out('multiview').click()
    await expect(window.locator('[data-monitor="program"]')).toHaveCount(1)
    await expect(window.locator('div[data-source="cam:pulpit"]').first()).toBeVisible()
    await choose(outputs, 'Lobby TV', 'color:1')
    await expect(window.locator('video')).toHaveCount(0)
    expect((await settings(h)).display.outputs.find((o) => o.id === lobby.id)).toMatchObject({ role: 'live', liveSource: 'color:1' })

    // The keys are for one screen at a time; the name goes on to the next.
    const hall = await add('Hall')
    await invoke(h.page, 'program:updateOutput', hall.id, { role: 'live' })
    await h.page.getByRole('button', { name: 'Video out 1', exact: true }).click()
    const second = h.page.getByRole('group', { name: 'Video out 2', exact: true })
    await expect(second.locator('[data-out="program"]')).toHaveAttribute('aria-pressed', 'true')
    await second.locator('[data-out="slides"]').click()
    await is((v) => v.outs.map((o) => o.source)).toEqual(['color:1', 'slides'])

    // Among the screens in the Program panel it is named, not drawn.
    await goTo(h.page, 'service')
    await expect(h.page.locator('[data-live-plate]:visible')).toHaveCount(2)
    await goTo(h.page, 'live')
    for (const o of [lobby, hall]) await invoke(h.page, 'program:removeOutput', o.id)
    await is((v) => v.outs).toEqual([])
    await invoke(h.page, 'program:setLive', false)
  })
})

/* =========================================================== an ATEM */

test.describe('an ATEM', () => {
  test.setTimeout(120_000)
  let h: LiveHarness
  const t = tools(() => h)
  const { button, is, type, slide, choose } = t
  const patch = (streamSettings: Record<string, unknown>): Promise<unknown> => invoke(h.page, 'settings:patch', { stream: streamSettings })

  test.beforeAll(async () => {
    // The macros last a minute in the pretend ATEM, so Stop has something to stop.
    h = await launchLive({ env: { AUTOSERMON_FAKE_ATEM: '1', AUTOSERMON_FAKE_ATEM_MACRO_MS: '60000' } })
    await invoke(h.page, 'program:setupScreens')
    await invoke(h.page, 'settings:patch', { inputs: twoCameras(h), stream: { inputsAdded: true, auto: { mode: 'off' } } })
  })

  test.afterAll(async () => {
    if (h) {
      await invoke(h.page, 'stream:stop').catch(() => undefined)
      await invoke(h.page, 'atem:disconnect').catch(() => undefined)
      await invoke(h.page, 'stream:clearKey').catch(() => undefined)
    }
    await h?.close()
  })

  test('without an address it is set up first; with one it connects, and the page names it', async () => {
    await patch({ switcher: 'atem', sender: 'atem', atem: { address: '', multiviewDevice: '', programDevice: '' } })
    await goTo(h.page, 'live')
    const status = h.page.locator('[data-switcher-status]')
    await expect(status).toHaveAttribute('data-switcher-status', 'off')
    await expect(status).toContainText('ATEM not connected')
    // Nothing of the panel can be pressed but the recording and the stream, which are this computer's too.
    await expect(action(h.page, 'ftb')).toBeDisabled()
    await expect(h.page.locator('[data-effect="mix"]')).toBeDisabled()
    await expect(h.page.locator('[data-palette="transition"]')).toHaveCount(0)
    await expect(streamKey(h.page, 'On air')).toBeEnabled()
    await button(status, 'Set up…').click()
    await expect.poll(() => storeState<string>(h.page, 'settingsPage')).toBe('live')
    await expect(h.page.getByRole('tab', { name: 'Switcher', exact: true })).toHaveAttribute('aria-selected', 'true')

    await patch({ atem: { address: '192.168.10.240' } })
    await goTo(h.page, 'live')
    if ((await view(h)).status === 'off') await button(status, 'Connect').click()
    await expect(status).toHaveAttribute('data-switcher-status', 'connected')
    await expect(status).toContainText('ATEM Mini Extreme · 8.1.1')
    await expect(action(h.page, 'ftb')).toBeEnabled()
    await expect(h.page.locator('[data-palette="transition"]')).toHaveCount(1)
  })

  test('with no picture from it, its inputs are tiles by name: a click is Preview, a double-click is Program', async () => {
    await expect(tile(h.page, 'atem:3')).toContainText('Camera 3')
    await tile(h.page, 'atem:3').click()
    await is((v) => v.preview).toBe('atem:3')
    await tile(h.page, 'atem:5').dblclick()
    await is((v) => v.program).toBe('atem:5')
    // The two rows: every input, what it makes itself, and black.
    await bus(h.page, 'preview', 'atem:8').click()
    await is((v) => v.preview).toBe('atem:8')
    await bus(h.page, 'program', 'atem:1000').click()
    await is((v) => v.program).toBe('atem:1000')
    await expect(bus(h.page, 'program', 'atem:1000')).toHaveAttribute('aria-pressed', 'true')
    await expect(h.page.getByTitle('Add a camera')).toHaveCount(0)
  })

  test('with its multiview on a capture device, each window of the picture is clickable', async () => {
    await patch({ atem: { multiviewDevice: h.cam } })
    const win = (n: number): Locator => h.page.locator(`button[data-window][data-source="atem:${n}"]`)
    await expect(win(2)).toHaveCount(1, { timeout: 30_000 })
    await win(2).click()
    await is((v) => v.preview).toBe('atem:2')
    await expect(win(2)).toHaveClass(/onPreview/)
    await win(7).dblclick()
    await is((v) => v.program).toBe('atem:7')
    await expect(win(7)).toHaveClass(/onProgram/)
    // A Live screen has the picture that comes in from it; what the ATEM's own outputs carry is still the ATEM's.
    const screen = await invoke<Output>(h.page, 'program:addOutput', 'Lobby TV', null, { windowed: true, size: { width: 1280, height: 720 } })
    await invoke(h.page, 'program:updateOutput', screen.id, { role: 'live', liveSource: 'multiview' })
    await invoke(h.page, 'program:setLive', true)
    await showsIn((points) => colorsIn(h, screen.id, points), 'the multiview on a Live screen', [[[0.05, 0.1], LEFT], [[0.95, 0.1], RIGHT]])
    expect((await view(h)).outs.map((o) => o.name)).not.toContain('Lobby TV')
    await invoke(h.page, 'program:setLive', false)
    await invoke(h.page, 'program:removeOutput', screen.id)
    await patch({ atem: { multiviewDevice: '' } })
    await expect(win(2)).toHaveCount(0)
  })

  test('every effect, the rate, the fader bar, and what goes with the next transition', async () => {
    for (const e of EFFECTS) {
      await h.page.locator(`[data-effect="${e.id}"]`).click()
      await is((v) => v.transition.style, e.label).toBe(e.style)
      if (e.pattern) await is((v) => v.transition.wipe.pattern, e.label).toBe(e.pattern)
      if (e.move) await is((v) => v.transition.dve?.move, e.label).toBe(e.move)
    }
    const transition = await palette(h.page, 'transition')
    for (const [label, style] of [['Dip', 'dip'], ['Wipe', 'wipe'], ['DVE', 'dve'], ['Sting', 'sting'], ['Mix', 'mix']] as const) {
      await transition.getByRole('tab', { name: label, exact: true }).click()
      await is((v) => v.transition.style, label).toBe(style)
      await expect(transition.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true')
    }
    // The ATEM counts frames: half a second is 15 of its 30 a second.
    await type(transition, 'Transition rate', '0.5')
    await is((v) => v.transition.rateMs).toBe(500)
    await expect(key(h.page, 'Duration', '0.5 seconds')).toHaveAttribute('aria-pressed', 'true')
    await key(h.page, 'Duration', '1 second').click()
    await is((v) => v.transition.rateMs).toBe(1000)
    // Escape leaves the field with the number it had.
    const rate = transition.getByLabel('Transition rate', { exact: true })
    await rate.click()
    await rate.fill('3')
    await h.page.keyboard.press('Escape')
    await h.page.waitForTimeout(300)
    expect((await view(h)).transition.rateMs).toBe(1000)
    await expect(rate).not.toBeFocused()

    const fader = h.page.getByRole('slider', { name: 'Fader bar' })
    const before = await view(h)
    // On a narrow screen the panel is scrolled sideways to it.
    await fader.scrollIntoViewIfNeeded()
    const box = (await fader.boundingBox())!
    await h.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await is((v) => v.transition.position).toBeGreaterThan(0.3)
    expect((await view(h)).transition.position).toBeLessThan(0.7)
    await fader.focus()
    await h.page.keyboard.press('End')
    await is((v) => v.program).toBe(before.preview)
    await is((v) => v.transition.position).toBe(0)
    await expect(fader, 'the bar stayed where the key left it').toHaveValue('0')

    // Four keys, and always something to take.
    for (const k of [1, 3]) await button(transition, `Key ${k}`).click()
    await is((v) => v.transition.next.keys).toEqual([true, false, true, false])
    await button(transition, 'Background').click()
    await is((v) => v.transition.next.background).toBe(false)
    await button(transition, 'Background').click()
    await is((v) => v.transition.next.background).toBe(true)
    for (const k of [1, 3]) await button(transition, `Key ${k}`).click()
    await is((v) => v.transition.next.keys).toEqual([false, false, false, false])
    await button(transition, 'Background').click()
    await h.page.waitForTimeout(300)
    expect((await view(h)).transition.next.background, 'a transition with nothing in it').toBe(true)

    await transition.getByRole('tab', { name: 'Dip', exact: true }).click()
    await choose(transition, 'Dip source', 'atem:2001')
    await is((v) => v.transition.dip).toBe('atem:2001')
    await transition.getByRole('tab', { name: 'Wipe', exact: true }).click()
    await slide(transition, 'Wipe softness', 0.25)
    await is((v) => v.transition.wipe.softness).toBeCloseTo(0.25, 2)
    await transition.getByRole('tab', { name: 'Mix', exact: true }).click()
  })

  test('its four keys and two downstream keys, and Fade to black', async () => {
    const count = await view(h)
    expect([count.keys.length, count.dsks.length]).toEqual([4, 2])
    for (let k = 1; k <= 4; k++) {
      await key(h.page, `Key ${k}`, `Key ${k} On`).click()
      await is((v) => v.keys[k - 1].onAir, `Key ${k} on`).toBe(true)
      await expect(key(h.page, `Key ${k}`, `Key ${k} On`)).toHaveAttribute('aria-pressed', 'true')
      await key(h.page, `Key ${k}`, `Key ${k} Off`).click()
      await is((v) => v.keys[k - 1].onAir, `Key ${k} off`).toBe(false)
    }
    const k1 = await palette(h.page, 'key1')
    for (const { id, label } of KEY_TYPES) {
      await k1.getByRole('tab', { name: label, exact: true }).click()
      await is((v) => v.keys[0].type, label).toBe(id)
    }
    await choose(k1, 'Key 1 fill source', 'atem:4')
    await is((v) => v.keys[0].fill).toBe('atem:4')
    await k1.getByRole('tab', { name: 'Luma', exact: true }).click()
    await choose(k1, 'Key 1 key source', 'atem:3021')
    await is((v) => v.keys[0].key).toBe('atem:3021')
    await slide(k1, 'Key 1 clip', 0.3)
    await is((v) => v.keys[0].luma.clip).toBeCloseTo(0.3, 2)
    // Picture in picture is Key 1 as a box.
    await key(h.page, 'Picture in picture', 'Bottom left').click()
    await button(h.page.getByRole('group', { name: 'Picture in picture', exact: true }), 'Picture in picture on').click()
    await is((v) => ({ type: v.keys[0].type, on: v.keys[0].onAir })).toEqual({ type: 'dve', on: true })
    await expect(key(h.page, 'Picture in picture', 'Bottom left')).toHaveAttribute('aria-pressed', 'true')
    await button(h.page.getByRole('group', { name: 'Picture in picture', exact: true }), 'Picture in picture off').click()
    await is((v) => v.keys[0].onAir).toBe(false)

    for (let d = 1; d <= 2; d++) {
      const dsk = await palette(h.page, `dsk${d}`)
      await button(dsk, `DSK ${d} tie`).click()
      await is((v) => v.dsks[d - 1].tie, `DSK ${d} tie`).toBe(true)
      await button(dsk, `DSK ${d} tie`).click()
      await is((v) => v.dsks[d - 1].tie).toBe(false)
      await key(h.page, `DSK ${d}`, `DSK ${d} On`).click()
      await is((v) => v.dsks[d - 1].onAir, `DSK ${d} on`).toBe(true)
      await expect(button(dsk, `DSK ${d} on air`)).toHaveAttribute('aria-pressed', 'true')
      await button(dsk, `DSK ${d} auto`).click()
      await is((v) => v.dsks[d - 1].onAir, `DSK ${d} auto off`).toBe(false)
    }
    // Tied, it goes with the next transition, and is done tying.
    await button(h.page.locator('[data-palette="dsk1"]'), 'DSK 1 tie').click()
    await is((v) => v.dsks[0].tie).toBe(true)
    await action(h.page, 'auto').click()
    await is((v) => v.dsks[0].onAir).toBe(true)
    await is((v) => v.dsks[0].tie).toBe(false)
    await key(h.page, 'DSK 1', 'DSK 1 Off').click()
    await is((v) => v.dsks[0].onAir).toBe(false)

    await action(h.page, 'ftb').click()
    await is((v) => v.fade.black).toBe(true)
    await expect(action(h.page, 'ftb')).toHaveAttribute('aria-pressed', 'true')
    await action(h.page, 'ftb').click()
    await is((v) => v.fade.black).toBe(false)
  })

  test('its macros run, stop, and are recorded', async () => {
    const macros = await palette(h.page, 'macros')
    await expect(button(macros, 'Stop')).toHaveCount(0)
    await button(macros, 'Wide shot').click()
    await is((v) => v.macroRunning).toBe('0')
    await expect(h.page.locator('[data-macro="0"]')).toHaveAttribute('aria-pressed', 'true')
    // Another takes its place, from the panel.
    await h.page.locator('[data-macro="1"]').click()
    await is((v) => v.macroRunning).toBe('1')
    await button(macros, 'Stop').click()
    await is((v) => v.macroRunning).toBeNull()

    await button(macros, 'Record macro…').click()
    const dialog = h.page.getByRole('dialog', { name: 'Record macro' })
    await expect(dialog.getByRole('textbox')).toHaveValue('Macro 3')
    await dialog.getByRole('textbox').fill('Cut to the choir')
    await dialog.getByRole('button', { name: 'Record', exact: true }).click()
    await is((v) => v.macroRecording).not.toBeNull()
    await bus(h.page, 'program', 'atem:2').click()
    await button(macros, 'Stop recording').click()
    await is((v) => v.macroRecording).toBeNull()
    await is((v) => v.macros.map((m) => m.name)).toContain('Cut to the choir')
  })

  test('its mixer: On, AFV or Off with a level, and the headphones', async () => {
    const audio = await palette(h.page, 'audio')
    const channel = (v: SwitcherView, source: string) => v.audio!.channels.find((c) => c.source === source)!
    const id = channel(await view(h), 'atem:1').id
    const strip = audio.locator(`[data-audio="${id}"]`)
    for (const [label, mix] of [['Off', 'off'], ['On', 'on'], ['AFV', 'afv']] as const) {
      await strip.getByRole('tab', { name: label, exact: true }).click()
      await is((v) => channel(v, 'atem:1').mix, label).toBe(mix)
      await expect(strip.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true')
    }
    const level = strip.getByRole('slider')
    await level.focus()
    await h.page.keyboard.press('Home')
    await is((v) => channel(v, 'atem:1').gainDb).toBe(-60)
    await expect(strip).toContainText('-∞')
    await h.page.keyboard.press('End')
    await is((v) => channel(v, 'atem:1').gainDb).toBe(10)
    await expect(strip).toContainText('+10.0')
    expect(channel(await view(h), 'atem:2').gainDb, 'another input’s level moved with it').toBe(0)
    // The column over the input: the same channel.
    const column = h.page.getByRole('group', { name: 'Camera 1 audio', exact: true })
    await column.getByRole('button', { name: 'Camera 1 level reset', exact: true }).click()
    await is((v) => channel(v, 'atem:1').gainDb).toBe(0)
    await column.getByRole('button', { name: 'Camera 1 quieter', exact: true }).click()
    await is((v) => channel(v, 'atem:1').gainDb).toBe(-1)
    await slide(audio, 'Master level', -3)
    await is((v) => v.audio!.masterDb).toBe(-3)
  })

  test('its outputs, cameras, super source, colors and media players', async () => {
    // An output from the panel, then the next one.
    const outs = await palette(h.page, 'outputs')
    const [first, second] = (await view(h)).outs
    const group = (n: number): Locator => h.page.getByRole('group', { name: `Video out ${n}`, exact: true })
    await group(1).locator('[data-out="atem:3"]').click()
    await is((v) => v.outs[0].source).toBe('atem:3')
    await group(1).getByRole('button', { name: 'Video out 1' }).click()
    await group(2).locator('[data-out="atem:10010"]').click()
    await is((v) => v.outs[1].source).toBe('atem:10010')
    await choose(outs, first.name, 'atem:9001')
    await is((v) => v.outs[0].source).toBe('atem:9001')
    await choose(outs, second.name, 'atem:1')
    await is((v) => v.outs[1].source).toBe('atem:1')

    const camera = await palette(h.page, 'camera')
    await expect(camera.getByRole('combobox', { name: 'Camera', exact: true }).locator('option')).toHaveText(['Camera 1', 'Camera 2'])
    await slide(camera, 'Camera 1 gain', 0.8)
    await is((v) => v.cameras['atem:1'].find((c) => c.id === 'gain')!.value).toBeGreaterThan(0.6)
    const column = h.page.getByRole('group', { name: 'Camera 2 camera', exact: true })
    await column.getByRole('button', { name: 'Camera 2 focus', exact: true }).click()
    await expect(camera.getByRole('combobox', { name: 'Camera', exact: true })).toHaveValue('atem:2')
    const focus = (v: SwitcherView): number => v.cameras['atem:2'].find((c) => c.id === 'focus')!.value
    const was = focus(await view(h))
    await column.getByRole('button', { name: was > 0.9 ? 'Camera 2 down' : 'Camera 2 up', exact: true }).click()
    await is(focus).not.toBe(was)
    // An input with no camera the switcher can set has nothing to press.
    await expect(h.page.getByRole('group', { name: 'Camera 5 camera', exact: true }).getByRole('button', { name: 'Camera 5 gain', exact: true })).toBeDisabled()

    const s = await palette(h.page, 'super')
    await button(s.getByRole('group', { name: 'Layout', exact: true }), 'Four').click()
    await is((v) => v.super!.boxes.filter((b) => b.on).length).toBe(4)
    await s.getByRole('tab', { name: 'Box 3', exact: true }).click()
    await choose(s, 'Box 3 source', 'atem:6')
    await is((v) => v.super!.boxes[2].source).toBe('atem:6')

    const field = (await palette(h.page, 'colors')).getByTitle('Color 2', { exact: true }).last()
    await field.fill('#2040a0')
    await field.press('Enter')
    await expect
      .poll(async () => {
        const hex = (await view(h)).colors[1].color
        return near([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb, [32, 64, 160], 6)
      })
      .toBe(true)

    const players = await palette(h.page, 'players')
    await players.getByRole('combobox', { name: 'Media player 1 media', exact: true }).click()
    await expect(h.page.locator('[role=option]').filter({ hasText: 'Welcome' })).toBeVisible()
    await h.page.locator('[role=option]').filter({ hasText: 'Welcome' }).click()
    await is((v) => v.players[0].media?.name).toBe('Welcome')
  })

  test('Stream On air and Record Rec are the ATEM’s own here, and ending the stream asks first', async () => {
    await patch({ service: 'custom', serverUrl: 'rtmp://127.0.0.1:20180/live' })
    await invoke(h.page, 'stream:setKey', 'spec-130-key')
    await expect.poll(async () => (await settings(h)).stream.hasKey).toBe(true)
    await streamKey(h.page, 'On air').click()
    await is((v) => v.streaming?.state).toBe('streaming')
    await expect(h.page.locator('[data-health]')).toBeVisible()
    await expect(streamKey(h.page, 'On air')).toHaveAttribute('aria-pressed', 'true')

    const dialog = h.page.getByRole('dialog', { name: 'End the stream?' })
    await streamKey(h.page, 'Off').click()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(dialog).toBeHidden()
    await h.page.waitForTimeout(500)
    expect((await view(h)).streaming?.state, 'Cancel ended the stream').toBe('streaming')
    await streamKey(h.page, 'Off').click()
    await expect(dialog).toBeVisible()
    await h.page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await h.page.waitForTimeout(500)
    expect((await view(h)).streaming?.state, 'Esc ended the stream').toBe('streaming')
    await streamKey(h.page, 'Off').click()
    await dialog.getByRole('button', { name: 'End stream', exact: true }).click()
    await is((v) => v.streaming?.state).toBe('idle')
    await expect(streamKey(h.page, 'Off')).toHaveAttribute('aria-pressed', 'true')
  })
})
