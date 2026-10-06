/**
 * One slide to the next on the screens, without a dip.
 *
 * Reported from the desk: on a fade, a theme's text box went with its words
 * and came back, and a slide with media in it dipped. Every change dropped
 * the old slide and faded the new one in from nothing. Now what the two
 * slides share carries on: the box stays and takes its new words at once,
 * the same background stays, and only what changes fades — the new over the
 * old, which stays whole beneath it until covered.
 *
 * Watched in pixels, frame after frame, on an audience screen.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Background, Layer, Output, ServiceItem, Slide } from '../../src/shared/types'

let h: Harness
let outputId = ''
const ITEM = 'e2e143-item'

const BOX = { x: 160, y: 640, w: 1600, h: 300 }
const words = (id: string, text: string): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: BOX,
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text,
    style: defaultTextStyle({ fontSize: 80, boxBackground: '#c03030', boxOpacity: 100, padding: 40 }),
    highlights: [],
    linkedKey: null
  }) as Layer
const solid = (value: string): Background => ({ type: 'solid', value })
const slideOf = (id: string, text: string, bg: Background): Slide => ({
  id,
  kind: 'text',
  background: bg,
  transition: { kind: 'fade', duration: 700 },
  layers: [words(`${id}-w`, text)]
})

const SLIDES = [
  slideOf('e2e143-0', 'Amazing grace', solid('#204060')),
  slideOf('e2e143-1', 'How sweet the sound', solid('#204060')),
  slideOf('e2e143-2', 'That saved a wretch', solid('#e08000'))
]

type RGB = [number, number, number]

/** The audience screen's colour at points on the 1920x1080 canvas, `count` times, as fast as it can be read. */
const sample = async (points: Array<[number, number]>, count: number): Promise<RGB[][]> => {
  // Where the picture is in the window: a window that is not 16:9 has it in the middle.
  const screen = h.app.windows().find((w) => w.url().includes(outputId))!
  const frame = await screen.evaluate(() => {
    const r = (document.querySelector('[data-program-content]') as HTMLElement).getBoundingClientRect()
    return { x: r.x, y: r.y, w: r.width, h: r.height, inner: innerWidth }
  })
  return h.app.evaluate(
    async ({ BrowserWindow }, { id, points, count, frame }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(`output=${encodeURIComponent(id)}`))!
      const out: Array<Array<[number, number, number]>> = []
      for (let n = 0; n < count; n++) {
        const image = await win.webContents.capturePage()
        const { width, height } = image.getSize()
        const k = width / frame.inner
        const bitmap = image.toBitmap()
        out.push(
          points.map(([x, y]) => {
            const px = Math.min(width - 1, Math.round((frame.x + (x / 1920) * frame.w) * k))
            const py = Math.min(height - 1, Math.round((frame.y + (y / 1080) * frame.h) * k))
            const i = (py * width + px) * 4
            // BGRA.
            return [bitmap[i + 2], bitmap[i + 1], bitmap[i]] as [number, number, number]
          })
        )
      }
      return out
    },
    { id: outputId, points, count, frame }
  )
}

const near = (a: RGB, b: RGB, tolerance = 14): boolean => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance)
const show = (i: number): Promise<unknown> =>
  invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: i, slide: SLIDES[i] })
/** Inside the box, in its padding, clear of the words; and the background, clear of the box. */
const IN_BOX: [number, number] = [BOX.x + 12, BOX.y + 12]
const IN_BG: [number, number] = [60, 60]

test.beforeAll(async () => {
  h = await launch()
  const now = Date.now()
  const item: ServiceItem = {
    id: ITEM,
    kind: 'presentation',
    name: 'E2E143 hymn',
    color: '#8b9cf5',
    slides: SLIDES,
    tags: [],
    arrangement: null,
    folderId: null,
    themeId: null,
    createdAt: now,
    updatedAt: now
  }
  await invoke(h.page, 'library:saveItem', item)
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  outputId = (await invoke<Output>(h.page, 'program:addOutput', 'Screen 143', null, { windowed: true })).id
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(outputId)), { timeout: 20_000 }).toBe(true)
})

test.afterAll(async () => {
  await h?.close()
})

test('new words in the same box: the box and the background hold, frame after frame', async () => {
  await show(0)
  const screen = h.app.windows().find((w) => w.url().includes(outputId))!
  await screen.waitForFunction(() => (document.querySelector('[data-program-content]')?.textContent ?? '').includes('Amazing grace'))
  await screen.waitForTimeout(1200)
  const [[box, bg]] = await sample([IN_BOX, IN_BG], 1)
  expect(near(box!, [0xc0, 0x30, 0x30]), `box ${box}`).toBe(true)
  expect(near(bg!, [0x20, 0x40, 0x60]), `background ${bg}`).toBe(true)
  // The box's element, marked: it is the one that carries the next words.
  await screen.evaluate(() => {
    ;(document.querySelector('[data-program-content] [data-slide-layer]') as HTMLElement & { __143?: boolean }).__143 = true
  })

  await show(1)
  const frames = await sample([IN_BOX, IN_BG], 12)
  for (const [i, [b, g]] of frames.entries()) {
    expect(near(b!, box!), `frame ${i}: the box dipped to ${b}`).toBe(true)
    expect(near(g!, bg!), `frame ${i}: the background dipped to ${g}`).toBe(true)
  }
  await screen.waitForFunction(() => (document.querySelector('[data-program-content]')?.textContent ?? '').includes('How sweet the sound'))
  expect(await screen.evaluate(() => (document.querySelector('[data-program-content] [data-slide-layer]') as HTMLElement & { __143?: boolean }).__143)).toBe(true)
  // And nothing faded: the words were simply new.
  expect(await screen.locator('[data-layer-fade]').count()).toBe(0)
})

test('a new background comes in over the old, never through black, while the box holds', async () => {
  await show(1)
  await h.page.waitForTimeout(1200)
  const [[box]] = await sample([IN_BOX], 1)
  await show(2)
  const frames = await sample([IN_BOX, IN_BG], 14)
  const from: RGB = [0x20, 0x40, 0x60]
  const to: RGB = [0xe0, 0x80, 0x00]
  for (const [i, [b, g]] of frames.entries()) {
    expect(near(b!, box!), `frame ${i}: the box dipped to ${b}`).toBe(true)
    // Each channel on the way from the old colour to the new, never below both.
    for (let c = 0; c < 3; c++) {
      const lo = Math.min(from[c]!, to[c]!) - 14
      const hi = Math.max(from[c]!, to[c]!) + 14
      expect(g![c]! >= lo && g![c]! <= hi, `frame ${i}: the background went to ${g}`).toBe(true)
    }
  }
  // It arrives.
  await expect.poll(async () => near((await sample([IN_BG], 1))[0]![0]!, to)).toBe(true)
})
