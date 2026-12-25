/**
 * Broadcast looks (Dec 2026): what a livestream's graphics need from the
 * screens.
 *
 * - A layer comes in with an entrance of its own (a wipe, a slide from a
 *   side) and goes with an exit of its own, on a clear and on the next slide,
 *   and the next slide is up at once rather than waiting for it.
 * - Words come in a word at a time.
 * - A QR code is drawn on the screens, and on the web display from the app's
 *   own encoder.
 * - Verses set in a slide theme: the words in its Text box and the reference
 *   in its Reference box; after a while the reading moves to another theme
 *   (full screen, then beside the camera), and a layer both themes have is
 *   the same element, moved rather than made again.
 */
import { expect, test, chromium, type Browser, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, menuEntry, pickTheme, themesIn, type Harness } from './helpers'
import { saveNow } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import { BROADCAST, broadcastLooks, dummyBrand } from '../fixtures/broadcast-looks'
import type { Layer, LayerMotion, Output, Slide, Theme } from '../../src/shared/types'
import type { ServerStatus } from '../../src/shared/ipc'

test.describe.configure({ mode: 'serial' })

const P = 'e2e174'
const ITEM = `${P}-item`
const PORT = 19_874
let h: Harness
let screen: Page
let output: Output
let browser: Browser | undefined
let display: Page

/** A profile on Standard, the plan that includes the web display (see spec 57). */
function standardProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'autosermon-e2e-174-'))
  writeFileSync(
    join(dir, 'account.json'),
    JSON.stringify({
      version: 1,
      account: {
        signedIn: true,
        email: 'spec174@church.test',
        plan: 'standard',
        active: true,
        usage: { credits: 0, minutes: 0, since: new Date().toISOString(), devices: 1 }
      },
      unreported: { credits: 0, minutes: 0 }
    }),
    'utf8'
  )
  return dir
}

const base = { rotation: 0, opacity: 1, visible: true, locked: false }

const bar = (id: string, name: string, rect: Layer['rect'], extra: Partial<Layer> = {}): Layer =>
  ({ id, kind: 'shape', name, rect, ...base, shape: 'rectangle', fill: '#0b1d3a', stroke: null, radius: 0, ...extra }) as Layer

const words = (id: string, text: string, extra: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: { x: 160, y: 300, w: 1600, h: 300 },
    ...base,
    text,
    style: defaultTextStyle({ fontSize: 72 }),
    highlights: [],
    linkedKey: null,
    ...extra
  }) as Layer

// A cut, as the app's own shows are.
const slideOf = (id: string, layers: Layer[]): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'none', duration: 0 },
  layers
})

const show = (i: number, slide: Slide): Promise<unknown> =>
  invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: i, slide })

const verse = (chapter: number, n: number, text: string) => ({
  type: 'scripture',
  ref: `Test ${chapter}:${n}`,
  translation: 'KJV',
  verses: [{ ref: `Test ${chapter}:${n}`, bookIndex: 0, book: 'Test', chapter, verse: n, text, translation: 'KJV' }]
})

interface Started {
  name: string
  layer: string
  leaving: boolean
}

/** Starts a fresh record of the animations that begin on the screen: their name, their layer, and whether it is leaving. */
const listen = (): Promise<void> =>
  screen.evaluate(() => {
    const w = window as unknown as { __174?: Started[]; __174on?: boolean }
    w.__174 = []
    if (w.__174on) return
    w.__174on = true
    document.addEventListener(
      'animationstart',
      (e) => {
        const el = e.target as HTMLElement
        w.__174?.push({
          name: e.animationName,
          layer: el.closest('[data-slide-layer]')?.getAttribute('data-slide-layer') ?? '',
          leaving: el.closest('[data-program-leaving]') !== null
        })
      },
      true
    )
  })

const started = (): Promise<Started[]> => screen.evaluate(() => (window as unknown as { __174: Started[] }).__174)

const present = (id: string): Promise<boolean> =>
  screen.evaluate((layer) => document.querySelector(`[data-slide-layer="${layer}"]`) !== null, id)

/** Where a layer is painted, in screen pixels. */
const rectOf = (selector: string): Promise<{ x: number; y: number; w: number; h: number } | null> =>
  screen.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height }
  }, selector)

const near = (actual: number, expected: number, tolerance: number, what: string): void => {
  expect(Math.abs(actual - expected), `${what}: ${actual} is not near ${expected}`).toBeLessThanOrEqual(tolerance)
}

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch({ userData: standardProfile() })
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  output = await invoke<Output>(h.page, 'program:addOutput', 'Screen 174', null, { windowed: true })
  await invoke(h.page, 'settings:patch', { network: { port: PORT }, display: { web: { enabled: true, outputId: output.id } } })
  const status = await invoke<ServerStatus>(h.page, 'server:start')
  expect(status.running, 'the local server did not start').toBe(true)
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(output.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(output.id))!
  await screen.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  await browser?.close()
  if (h) {
    await invoke(h.page, 'program:clear').catch(() => undefined)
    await invoke(h.page, 'server:stop').catch(() => undefined)
  }
  await h?.close()
})

const MOTION: LayerMotion = {
  in: [{ effect: 'wipe', side: 'left', delay: 0, duration: 400, ease: 'smooth' }],
  out: [{ effect: 'slide', side: 'right', delay: 0, duration: 500, ease: 'smooth' }]
}
const BAR_RECT = { x: 0, y: 880, w: 1920, h: 140 }

test('a layer comes in with its own entrance and goes with its own exit, and the next slide does not wait for it', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await listen()
  await show(0, slideOf(`${P}-a`, [bar(`${P}-bar`, 'Bar', BAR_RECT, { motion: MOTION }), words(`${P}-a-w`, 'First slide')]))
  await expect.poll(async () => (await started()).some((a) => a.name === 'mo-wipe-left' && a.layer === `${P}-bar`), { timeout: 5000 }).toBe(true)
  await screen.waitForTimeout(700)

  // The next slide has no bar: it plays its exit, under the new words already up.
  await listen()
  await show(1, slideOf(`${P}-b`, [words(`${P}-b-w`, 'Second slide')]))
  await expect.poll(async () => (await started()).some((a) => a.name === 'mo-slide-right' && a.layer === `${P}-bar`), { timeout: 5000 }).toBe(true)
  expect(await present(`${P}-bar`), 'the bar was taken off without its exit').toBe(true)
  expect(await present(`${P}-b-w`), 'the next slide waited for the exit').toBe(true)
  await expect.poll(() => present(`${P}-bar`), { timeout: 3000, message: 'the bar stayed after its exit' }).toBe(false)

  // On a clear, as on the next slide.
  await show(2, slideOf(`${P}-c`, [bar(`${P}-bar2`, 'Bar', BAR_RECT, { motion: MOTION }), words(`${P}-c-w`, 'Third slide')]))
  await screen.waitForTimeout(800)
  await listen()
  await invoke(h.page, 'program:clear')
  await expect.poll(async () => (await started()).some((a) => a.name === 'mo-slide-right' && a.layer === `${P}-bar2` && a.leaving), { timeout: 5000 }).toBe(true)
  // The words, which have no exit, are gone at once; the bar once its exit has played.
  expect(await present(`${P}-c-w`) && (await screen.evaluate((id) => getComputedStyle(document.querySelector(`[data-slide-layer="${id}"]`)!).visibility, `${P}-c-w`)) !== 'hidden').toBe(false)
  await expect.poll(() => present(`${P}-bar2`), { timeout: 3000, message: 'the bar stayed after the clear' }).toBe(false)
})

test('words come in a word at a time', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await listen()
  const id = `${P}-d-w`
  await show(3, slideOf(`${P}-d`, [words(id, 'Grace upon grace today', { motion: { in: [{ effect: 'rise', pieces: 'word', stagger: 80, delay: 0, duration: 400, ease: 'smooth' }] } })]))
  await expect.poll(() => screen.evaluate((layer) => document.querySelectorAll(`[data-slide-layer="${layer}"] [data-motion-piece]`).length, id), { timeout: 5000 }).toBe(4)
  await expect.poll(async () => (await started()).filter((a) => a.name === 'mo-rise' && a.layer === id).length, { timeout: 5000 }).toBe(4)
  expect(await screen.evaluate((layer) => document.querySelector(`[data-slide-layer="${layer}"]`)?.textContent ?? '', id)).toContain('Grace upon grace today')
})

test('a QR code is drawn on the screens, and on the web display from the app’s encoder', async () => {
  const qr = {
    id: `${P}-qr`,
    kind: 'qr',
    name: 'QR code',
    rect: { x: 1500, y: 600, w: 300, h: 300 },
    ...base,
    text: 'https://example.org/give',
    color: '#000000',
    background: '#ffffff',
    margin: 2
  } as Layer
  await show(4, slideOf(`${P}-q`, [qr]))
  const path = (): Promise<string> =>
    screen.evaluate((layer) => document.querySelector(`[data-slide-layer="${layer}"] svg path`)?.getAttribute('d') ?? '', `${P}-qr`)
  // The top-left finder pattern first, two modules in for the margin.
  await expect.poll(path, { timeout: 5000 }).toMatch(/^M2 2h7v1h-7z/)
  const svg = await rectOf(`[data-slide-layer="${P}-qr"] svg`)
  expect(svg!.w, 'the code is not square').toBeCloseTo(svg!.h, 0)

  browser = await chromium.launch()
  display = await browser.newPage()
  await display.goto(`http://127.0.0.1:${PORT}/display`)
  const img = display.locator('img[src*="qr.svg"]').first()
  await expect(img).toBeVisible({ timeout: 10_000 })
  const res = await display.request.get(`http://127.0.0.1:${PORT}${await img.getAttribute('src')}`)
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toContain('image/svg+xml')
  expect(await res.text()).toContain('M2 2h7v1h-7z')
  // A colour that is not one is never written into the picture: the code is drawn black.
  const bad = await display.request.get(`http://127.0.0.1:${PORT}/qr.svg?t=x&c=${encodeURIComponent('red"/><script>')}`)
  expect(bad.status()).toBe(200)
  const drawn = await bad.text()
  expect(drawn).not.toContain('<script')
  expect(drawn).toContain('#000000')
  await display.close()
})

test('verses set in a slide theme move beside the camera after a while, the same panel moved, and a new reading starts full screen', async () => {
  test.setTimeout(120_000)
  const now = Date.now()
  const reference = { id: 'ref', name: 'Reference', style: defaultTextStyle({ fontSize: 44, color: '#f5b942' }), rect: { x: 160, y: 860, w: 1600, h: 90 }, sampleText: 'John 3:16' }
  const full: Theme = {
    id: `${P}-full`,
    name: `${P} Full`,
    system: false,
    active: true,
    background: { type: 'none', value: '' },
    textStyle: defaultTextStyle({ fontSize: 80, color: '#ffffff' }),
    textRect: { x: 160, y: 200, w: 1600, h: 600 },
    textSlots: [reference],
    layers: [bar(`${P}-full-panel`, 'Panel', { x: 0, y: 0, w: 1920, h: 1080 })],
    next: { themeId: `${P}-beside`, after: 3 },
    sampleText: 'Words',
    createdAt: now,
    updatedAt: now
  }
  const beside: Theme = {
    ...full,
    id: `${P}-beside`,
    name: `${P} Beside`,
    textRect: { x: 1000, y: 200, w: 840, h: 600 },
    textSlots: [{ ...reference, rect: { x: 1000, y: 860, w: 840, h: 90 } }],
    layers: [bar(`${P}-beside-panel`, 'Panel', { x: 960, y: 0, w: 960, h: 1080 })],
    next: null
  }
  await invoke(h.page, 'library:saveTheme', beside)
  await invoke(h.page, 'library:saveTheme', full)
  await invoke(h.page, 'program:updateOutput', output.id, { scriptureLayoutId: full.id })
  await invoke(h.page, 'program:clear')
  // A saved theme reaches the windows once its file is written: a verse put up before that comes up in the default theme, and moves to this one.
  await expect
    .poll(() => h.page.evaluate((id) => (window as unknown as { __STORE__: { getState: () => { themes: Theme[] } } }).__STORE__.getState().themes.some((t) => t.id === id), full.id), {
      timeout: 15_000
    })
    .toBe(true)
  await screen.waitForTimeout(500)

  const WORDS = '[data-slide-layer^="scripture:text:"]'
  const REF = '[data-slide-layer^="scripture:reference:"]'
  const text = (sel: string): Promise<string> => screen.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel)

  await invoke(h.page, 'program:show', verse(1, 1, 'In the beginning was the test'))
  // In the full theme: the words in its Text box, the reference in its Reference box, its panel over the whole screen.
  // All read in one frame: it moves on after three seconds, and a slow machine takes as long over several looks.
  const up = await screen.waitForFunction(
    ([panel, words, reference, said]) => {
      const [p, w, r] = [panel, words, reference].map((s) => document.querySelector<HTMLElement & { __174?: boolean }>(s))
      if (!p || !w || !r || !(w.textContent ?? '').includes(said)) return null
      p.__174 = true
      return { frame: { x: p.getBoundingClientRect().x, w: p.getBoundingClientRect().width }, words: w.getBoundingClientRect().x, reference: r.textContent ?? '' }
    },
    [`[data-slide-layer="${P}-full-panel"]`, WORDS, REF, 'In the beginning was the test'],
    { polling: 'raf', timeout: 5000 }
  )
  const first = (await up.jsonValue())!
  expect(first.reference).toContain('Test 1:1')
  const frame = first.frame
  const unit = frame.w / 1920
  near(first.words, frame.x + 160 * unit, 2, 'the words are not where the full theme puts them')

  // After three seconds, the reading moves beside the camera: the same panel, moved there.
  await expect.poll(() => present(`${P}-beside-panel`), { timeout: 6000, intervals: [40] }).toBe(true)
  expect(
    await screen.evaluate((id) => (document.querySelector(`[data-slide-layer="${id}"]`) as HTMLElement & { __174?: boolean }).__174 === true, `${P}-beside-panel`),
    'the panel was made again rather than moved'
  ).toBe(true)
  // It moves there (an edit of a slide on the screens is drawn where it now is at once: spec 116).
  expect(
    await screen.evaluate((id) => (document.querySelector(`[data-slide-layer="${id}"]`) as HTMLElement).getAnimations().length, `${P}-beside-panel`),
    'the panel jumped to its new place'
  ).toBeGreaterThan(0)
  await screen.waitForTimeout(900)
  const moved = (await rectOf(`[data-slide-layer="${P}-beside-panel"]`))!
  near(moved.x, frame.x + 960 * unit, 2, 'the panel did not move to the right half')
  near(moved.w, 960 * unit, 2, 'the panel is not half the screen wide')
  near((await rectOf(WORDS))!.x, frame.x + 1000 * unit, 2, 'the words did not move beside the camera')
  expect(await text(REF)).toContain('Test 1:1')

  // The next verse of the reading stays beside the camera.
  await invoke(h.page, 'program:show', verse(1, 2, 'And the test was good'))
  await expect.poll(() => text(WORDS), { timeout: 5000 }).toContain('And the test was good')
  await screen.waitForTimeout(400)
  expect(await present(`${P}-beside-panel`)).toBe(true)
  expect(await present(`${P}-full-panel`)).toBe(false)

  // Another chapter is a new reading: full screen again.
  await invoke(h.page, 'program:show', verse(2, 1, 'A new chapter begins'))
  await expect.poll(() => present(`${P}-full-panel`), { timeout: 3000, intervals: [40] }).toBe(true)
  await expect.poll(() => text(WORDS), { timeout: 5000, intervals: [40] }).toContain('A new chapter begins')

  await invoke(h.page, 'program:updateOutput', output.id, { scriptureLayoutId: null })
})

/** Calls one of the store's actions in the operator's window. */
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(
    async ([name, rest]) => {
      const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }).__STORE__.getState()
      return await st[name as string](...(rest as unknown[]))
    },
    [fn, args] as const
  )

test('a theme’s Verses section sets the theme a reading moves to, chosen by category, and leaves the screens to the looks', async () => {
  const savedTheme = async (id: string): Promise<Theme> =>
    (await invoke<{ themes?: Theme[] }>(h.page, 'library:parts', ['themes'], null)).themes!.find((t) => t.id === id)!
  await store('refreshLibrary')
  await store('openThemeEditor', `${P}-full`)
  await h.page.getByRole('button', { name: 'Slide', exact: true }).click()
  const section = h.page.locator('[data-theme-next]')
  await expect(section).toBeVisible()
  // Which screens set their verses in it is each screen's look's to say, not the theme's.
  await expect(section.getByRole('checkbox')).toHaveCount(0)

  // The theme the reading moves to, and after how long: saved on the theme at once.
  const then = section.getByRole('button', { name: 'Then move to', exact: true })
  await expect(then).toHaveAttribute('data-value', `${P}-beside`)
  await expect(then).toContainText(`${P} Beside`)
  await then.click()
  await menuEntry(h.page, 'None').click()
  await expect.poll(async () => (await savedTheme(`${P}-full`)).next ?? null).toBeNull()
  await expect(then).toHaveAttribute('data-value', '')
  await expect(section.getByLabel('Move after seconds', { exact: true }), 'no move, no wait').toHaveCount(0)
  await pickTheme(h.page, then, 'My themes', `${P} Beside`)
  await expect.poll(async () => (await savedTheme(`${P}-full`)).next).toEqual({ themeId: `${P}-beside`, after: 8 })
  const after = section.getByLabel('Move after seconds', { exact: true })
  await after.fill('4')
  await after.press('Enter')
  await expect.poll(async () => (await savedTheme(`${P}-full`)).next).toEqual({ themeId: `${P}-beside`, after: 4 })
  // A theme cannot move to itself.
  await then.click()
  const offered = await themesIn(h.page, 'My themes')
  expect(offered).toContain(`${P} Beside`)
  expect(offered).not.toContain(`${P} Full`)
  // Escape closes the menu alone: the editor it was opened in stays.
  await h.page.keyboard.press('Escape')
  await expect(h.page.getByRole('menu')).toHaveCount(0)
  await expect(h.page.locator('[data-screen-label="Slide editor"]'), 'Escape for the menu closed the theme editor').toBeVisible()

  // The editor's own Save, of an edit made before, keeps it.
  await h.page.getByPlaceholder('Untitled theme', { exact: true }).fill(`${P} Full screen`)
  await saveNow(h.page)
  await expect.poll(async () => (await savedTheme(`${P}-full`)).name).toBe(`${P} Full screen`)
  expect((await savedTheme(`${P}-full`)).next).toEqual({ themeId: `${P}-beside`, after: 4 })
  await store('setOverlay', { editorOpen: false, mediaModal: null })
})

test('lyrics and AI notes come up in slide themes with motion: the bar wipes in, the words rise, a note under its label', async () => {
  test.setTimeout(120_000)
  const looks = broadcastLooks(dummyBrand({ name: 'Test Chapel' }), null, Date.now())
  for (const theme of looks.themes) await invoke(h.page, 'library:saveTheme', theme)
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: BROADCAST.lyrics, scriptureLayoutId: BROADCAST.verse, notesLayoutId: BROADCAST.point })

  // A lyric line comes up in the bar, which wipes in; the line rises into it.
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await listen()
  await show(5, slideOf(`${P}-lyric`, [words(`${P}-lyric-w`, 'Amazing love how can it be')]))
  await expect.poll(async () => (await started()).some((a) => a.name === 'mo-wipe-left' && a.layer === 'broadcast-lyrics-bar'), { timeout: 5000 }).toBe(true)
  await expect.poll(async () => (await started()).some((a) => a.name === 'mo-rise' && a.layer === `${P}-lyric-w`), { timeout: 5000 }).toBe(true)
  const bar = (await rectOf('[data-slide-layer="broadcast-lyrics-bar"]'))!
  const lyric = (await rectOf(`[data-slide-layer="${P}-lyric-w"]`))!
  expect(lyric.y, 'the words are not in the bar').toBeGreaterThanOrEqual(bar.y - 1)

  // An AI note comes up as a key point, under its label.
  await invoke(h.page, 'program:show', { type: 'note', note: { id: `${P}-note`, text: 'Faith responds to challenges', type: 'point', at: Date.now(), starred: false, shared: true } })
  await expect.poll(() => screen.evaluate(() => document.querySelector('[data-slide-layer^="note:text:"]')?.textContent ?? ''), { timeout: 5000 }).toContain('Faith responds to challenges')
  expect(await screen.evaluate(() => document.querySelector('[data-slide-layer^="note:label:"]')?.textContent ?? '')).toMatch(/key point/i)
  expect(await present('broadcast-point-bar')).toBe(true)

  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: null, scriptureLayoutId: null, notesLayoutId: null })
})
