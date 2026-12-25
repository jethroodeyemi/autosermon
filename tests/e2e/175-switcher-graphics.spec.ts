/**
 * The screen plugged into an ATEM for its graphics (Settings › Live ›
 * Switcher › Graphics), with the pretend switcher keying that input on air:
 *
 * - a look filling the screen (a verse full screen, the verse beside a
 *   camera) goes to air as the graphics input once it is drawn whole, and
 *   the program goes back the moment it leaves;
 * - verse to verse in the same look stays on the graphics input;
 * - lyrics over the camera stay on the key;
 * - the key colour in what a camera sees neither keeps a look off air nor
 *   takes it back;
 * - a camera from the ATEM's own program is drawn on that screen as a hole
 *   in its key colour, and that look stays on the key (never the screen
 *   inside itself);
 * - nothing is cut while the switcher is not keying the input, and a cut
 *   the operator makes by hand is theirs.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, NO_AI_KEYS, type Harness } from './helpers'
import { BROADCAST, broadcastLooks, dummyBrand } from '../fixtures/broadcast-looks'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { SwitcherCommand } from '../../src/shared/switcher'
import type { Layer, Output, Settings, Slide, StreamState, VideoInput } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

/** The ATEM input the screen comes in on; the pretend switcher keys it on air (AUTOSERMON_FAKE_ATEM_KEY). */
const GRAPHICS = 5
const CAMERA_ID = 'e2e175-cam'
let h: Harness
let screen: Page
let output: Output
let cam = ''

const stream = (): Promise<StreamState> => invoke<StreamState>(h.page, 'stream:state')
/** The ATEM input on Program. */
const onAir = async (): Promise<number | null> => {
  const program = (await stream()).switcher.program
  return program ? Number(program.slice('atem:'.length)) : null
}
const press = (command: SwitcherCommand): Promise<void> => invoke(h.page, 'stream:command', command)
const settings = (): Promise<Settings> => invoke<Settings>(h.page, 'settings:get')
const setAtem = async (patch: Partial<Settings['stream']['atem']>): Promise<void> => {
  const atem = (await settings()).stream.atem
  await invoke(h.page, 'settings:patch', { stream: { atem: { ...atem, ...patch } } })
}

const verse = (v: number): unknown => ({
  type: 'scripture',
  ref: `Matthew 6:${v}`,
  translation: 'KJV',
  verses: [
    { ref: `Matthew 6:${v}`, bookIndex: 39, book: 'Matthew', chapter: 6, verse: v, text: 'But seek ye first the kingdom of God, and his righteousness.', translation: 'KJV' }
  ]
})

const lyric = (id: string, text: string): unknown => ({
  type: 'slide',
  itemId: 'e2e175-song',
  slideIndex: 0,
  slide: {
    id,
    kind: 'text',
    background: { type: 'none', value: '' },
    transition: { kind: 'none', duration: 0 },
    layers: [
      {
        id: `${id}-w`,
        kind: 'text',
        name: 'Text',
        rect: { x: 160, y: 300, w: 1600, h: 300 },
        rotation: 0,
        opacity: 1,
        visible: true,
        locked: false,
        text,
        style: defaultTextStyle({ fontSize: 72 }),
        highlights: [],
        linkedKey: null
      } as unknown as Layer
    ]
  } satisfies Slide
})

/** The program stays on this input for a while: sampled, so a cut away and back between two looks is caught too. */
const staysOn = async (input: number, ms: number): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    expect(await onAir()).toBe(input)
    await h.page.waitForTimeout(100)
  }
}

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch({ fakeAudio: true, env: { ...NO_AI_KEYS, AUTOSERMON_FAKE_ATEM: '1', AUTOSERMON_FAKE_ATEM_KEY: String(GRAPHICS) } })
  cam = await h.page.evaluate(async () => {
    await navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().forEach((t) => t.stop()))
    return (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'videoinput')!.label
  })
  const camera: VideoInput = { id: CAMERA_ID, name: 'Pulpit', device: cam, resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }
  await invoke(h.page, 'settings:patch', { inputs: { video: [camera] } })
  const looks = broadcastLooks(dummyBrand({ name: 'Grace Chapel' }), CAMERA_ID, Date.now())
  for (const theme of looks.themes) await invoke(h.page, 'library:saveTheme', theme)
  for (const prop of looks.props) await invoke(h.page, 'props:save', prop)

  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) {
    if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  }
  output = await invoke<Output>(h.page, 'program:addOutput', 'Graphics', null, { windowed: true })
  await invoke(h.page, 'program:updateOutput', output.id, {
    background: '#00b140',
    themeId: BROADCAST.lyrics,
    scriptureLayoutId: BROADCAST.verse,
    notesLayoutId: BROADCAST.point
  })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(output.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(output.id))!

  await invoke(h.page, 'settings:patch', { stream: { switcher: 'atem', sender: 'atem', auto: { mode: 'off' } } })
  await setAtem({ address: '192.168.10.240', multiviewDevice: '', programDevice: '', graphicsOutputId: output.id, graphicsInput: GRAPHICS, cutToGraphics: true })
  await invoke(h.page, 'atem:connect')
  await expect.poll(async () => (await stream()).switcher.status, { timeout: 10_000 }).toBe('connected')
  await expect.poll(async () => (await stream()).switcher.keys[0]).toMatchObject({ onAir: true, fill: `atem:${GRAPHICS}` })
})

test.afterAll(async () => {
  if (h) await invoke(h.page, 'atem:disconnect').catch(() => undefined)
  await h?.close()
})

test('a verse full screen goes to air as the graphics input once drawn whole, stays verse to verse, and goes back the moment it is cleared', async () => {
  test.setTimeout(60_000)
  await press({ kind: 'program', source: 'atem:1' })
  await expect.poll(onAir).toBe(1)

  const shown = Date.now()
  await invoke(h.page, 'program:show', verse(33))
  // Not before its entrances have played: through the key until then.
  await h.page.waitForTimeout(150)
  expect(await onAir()).toBe(1)
  await expect.poll(onAir, { timeout: 8000 }).toBe(GRAPHICS)
  const cutIn = Date.now() - shown
  expect((await stream()).auto.log[0]).toMatchObject({ source: `atem:${GRAPHICS}`, reason: 'A look filled the graphics screen', taken: true })

  // The same panel, new words: on the graphics input all the way through.
  await invoke(h.page, 'program:show', verse(34))
  await staysOn(GRAPHICS, 1500)
  expect((await stream()).auto.log.filter((l) => l.reason === 'The look left the graphics screen')).toHaveLength(0)

  const cleared = Date.now()
  await invoke(h.page, 'program:clear')
  await expect.poll(onAir, { timeout: 3000, intervals: [20] }).toBe(1)
  const cutBack = Date.now() - cleared
  console.log(`[175] graphics input on air ${cutIn} ms after the verse; back ${cutBack} ms after the clear`)
  expect(cutBack).toBeLessThan(500)
})

test('lyrics over the camera stay on the key', async () => {
  test.setTimeout(30_000)
  await invoke(h.page, 'program:show', lyric('l1', 'Amazing love, how can it be'))
  await expect(screen.getByText('Amazing', { exact: false }).first()).toBeVisible()
  await staysOn(1, 2500)
  await invoke(h.page, 'program:clear')
})

test('the verse beside a camera goes to air; with the camera the ATEM’s own program it is a hole in the key colour and stays on the key', async () => {
  test.setTimeout(60_000)
  await invoke(h.page, 'program:updateOutput', output.id, { scriptureLayoutId: BROADCAST.beside })
  await invoke(h.page, 'program:show', verse(33))
  await expect(screen.locator(`[data-video-input="${CAMERA_ID}"]`)).toHaveCount(1)
  await expect.poll(onAir, { timeout: 8000 }).toBe(GRAPHICS)
  await invoke(h.page, 'program:clear')
  await expect.poll(onAir, { timeout: 3000 }).toBe(1)

  // The same camera named as the capture device carrying the ATEM's program.
  await setAtem({ programDevice: cam, programDeviceIndex: 0 })
  await invoke(h.page, 'program:show', verse(33))
  const hole = screen.locator(`[data-key-hole="${CAMERA_ID}"]`)
  await expect(hole).toHaveCount(1)
  await expect(screen.locator(`[data-video-input="${CAMERA_ID}"]`)).toHaveCount(0)
  expect(await hole.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(0, 177, 64)')
  await staysOn(1, 2500)
  await invoke(h.page, 'program:clear')
  await setAtem({ programDevice: '' })
  await invoke(h.page, 'program:updateOutput', output.id, { scriptureLayoutId: BROADCAST.verse })
})

test('the key colour in what the camera sees neither keeps the look off air nor takes it back', async () => {
  test.setTimeout(60_000)
  // The green the pretend camera's picture is filled with.
  await invoke(h.page, 'program:updateOutput', output.id, { background: '#008700', scriptureLayoutId: BROADCAST.beside })
  await invoke(h.page, 'program:show', verse(33))
  await expect.poll(onAir, { timeout: 8000 }).toBe(GRAPHICS)
  // On air its picture is looked at every second.
  await staysOn(GRAPHICS, 2500)
  await invoke(h.page, 'program:clear')
  await expect.poll(onAir, { timeout: 3000 }).toBe(1)
  await invoke(h.page, 'program:updateOutput', output.id, { background: '#00b140', scriptureLayoutId: BROADCAST.verse })
})

test('nothing is cut while the input is not keyed on air; the key put back on air takes the look up; a cut by hand is the operator’s', async () => {
  test.setTimeout(60_000)
  await press({ kind: 'keyOnAir', key: 0, on: false })
  await expect.poll(async () => (await stream()).switcher.keys[0].onAir).toBe(false)
  await invoke(h.page, 'program:show', verse(33))
  await staysOn(1, 2500)

  await press({ kind: 'keyOnAir', key: 0, on: true })
  await expect.poll(onAir, { timeout: 5000 }).toBe(GRAPHICS)

  // The operator takes camera 3: the graphics are no longer the app's to give back.
  await press({ kind: 'program', source: 'atem:3' })
  await expect.poll(onAir).toBe(3)
  await invoke(h.page, 'program:clear')
  await staysOn(3, 1000)
})

test('Settings › Live › Switcher shows the graphics screen, its input and what cutting to it needs', async () => {
  test.setTimeout(30_000)
  await h.page.evaluate(() =>
    (window as unknown as { __STORE__: { getState: () => { setSettingsPage: (p: string, t: string) => void } } }).__STORE__.getState().setSettingsPage('live', 'Switcher')
  )
  const page = h.page
  await expect(page.getByText('Cut to it for full-screen looks', { exact: true })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Screen', exact: true })).toHaveValue(output.id)
  await expect(page.getByRole('combobox', { name: 'Input', exact: true })).toHaveValue(String(GRAPHICS))
  await expect(page.getByText(/keyed on air$/)).toHaveCount(0)
  await press({ kind: 'keyOnAir', key: 0, on: false })
  await expect(page.getByText(/^Needs .+ keyed on air$/)).toBeVisible()
  await press({ kind: 'keyOnAir', key: 0, on: true })
  await page.getByText('Cut to it for full-screen looks', { exact: true }).click()
  await expect.poll(async () => (await settings()).stream.atem.cutToGraphics).toBe(false)
})
