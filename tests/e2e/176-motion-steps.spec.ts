/**
 * Motion a theme can be built with (shared/motion.ts), on a screen.
 *
 * - The ruler: a lower third built in the engine from a broadcast lower
 *   third measured frame by frame (Dec 2026 study, 1280×720 source, ±40 ms):
 *   a panel wiped in behind a runner that crosses and is gone, a tag rising
 *   from behind the panel's edge, a divider growing up, a logo box growing out
 *   of a corner with the logo in it settling from 70%, a square sliding in to
 *   dock. Every animation is stopped at the measured moments and what the
 *   screen draws is read back: first that it is exactly the curve set (the
 *   instrument), then that it lands where the measured graphic was.
 * - A loop runs once the entrance is over; a shine sweeps a bright copy.
 * - New words in a box that stays up cross-fade, or leave by its exit as the
 *   new ones come in by its entrance; the box does not build again for a
 *   cross-fade.
 * - Build again on each slide plays the entrance on every slide.
 * - A theme's look change sets the pace a layer moves at into its new place.
 * - The theme editor's Animations panel makes all of it: effects added to an
 *   entrance, a tail, inside its box, a loop, build again, and the look change.
 */
import { expect, test, type Page } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import { saveNow } from './saving'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Layer, LayerMotion, MotionStep, Output, Slide, Theme } from '../../src/shared/types'

test.describe.configure({ mode: 'serial' })

const P = 'e2e176'
const ITEM = `${P}-item`
let h: Harness
let screen: Page
let output: Output

const base = { rotation: 0, opacity: 1, visible: true, locked: false }

const bar = (id: string, name: string, rect: Layer['rect'], motion?: LayerMotion, fill = '#0b1d3a'): Layer =>
  ({ id, kind: 'shape', name, rect, ...base, shape: 'rectangle', fill, stroke: null, radius: 0, ...(motion ? { motion } : {}) }) as Layer

const words = (id: string, text: string, motion?: LayerMotion, rect: Layer['rect'] = { x: 160, y: 300, w: 1600, h: 300 }): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect,
    ...base,
    text,
    style: defaultTextStyle({ fontSize: 72 }),
    highlights: [],
    linkedKey: null,
    ...(motion ? { motion } : {})
  }) as Layer

const slideOf = (id: string, layers: Layer[]): Slide => ({ id, kind: 'text', background: { type: 'none', value: '' }, transition: { kind: 'none', duration: 0 }, layers })

let shown = 0
const show = (slide: Slide): Promise<unknown> => invoke(h.page, 'program:show', { type: 'slide', itemId: ITEM, slideIndex: shown++, slide })

const present = (id: string): Promise<boolean> => screen.evaluate((layer) => document.querySelector(`[data-slide-layer="${layer}"]`) !== null, id)

/** The CSS animations running in a layer, by name, with their timing. */
interface Running {
  name: string
  delay: number
  duration: number
  iterations: number
  easing: string
}
const runningIn = (selector: string): Promise<Running[]> =>
  screen.evaluate(
    (sel) =>
      Array.from(document.querySelector(sel)?.getAnimations({ subtree: true }) ?? []).map((a) => {
        const t = (a.effect as KeyframeEffect).getTiming()
        return {
          name: (a as CSSAnimation).animationName ?? a.id,
          delay: Number(t.delay),
          duration: Number(t.duration),
          iterations: Number(t.iterations),
          easing: String(t.easing)
        }
      }),
    selector
  )

/** Starts a fresh record of the animations that begin in each layer. */
const listen = (): Promise<void> =>
  screen.evaluate(() => {
    const w = window as unknown as { __176?: Array<{ name: string; layer: string; out: boolean }>; __176on?: boolean }
    w.__176 = []
    if (w.__176on) return
    w.__176on = true
    document.addEventListener(
      'animationstart',
      (e) => {
        const el = e.target as HTMLElement
        w.__176?.push({ name: e.animationName, layer: el.closest('[data-slide-layer]')?.getAttribute('data-slide-layer') ?? '', out: el.closest('[data-words-out]') !== null })
      },
      true
    )
  })
const started = (): Promise<Array<{ name: string; layer: string; out: boolean }>> => screen.evaluate(() => (window as unknown as { __176: Array<{ name: string; layer: string; out: boolean }> }).__176)

test.beforeAll(async () => {
  test.setTimeout(120_000)
  h = await launch()
  for (const o of await invoke<Output[]>(h.page, 'program:outputs')) if (!o.windowed && o.enabled) await invoke(h.page, 'program:updateOutput', o.id, { enabled: false })
  output = await invoke<Output>(h.page, 'program:addOutput', 'Screen 176', null, { windowed: true })
  await invoke(h.page, 'program:setLive', true)
  await expect.poll(() => h.app.windows().some((w) => w.url().includes(output.id)), { timeout: 20_000 }).toBe(true)
  screen = h.app.windows().find((w) => w.url().includes(output.id))!
  await screen.waitForLoadState('domcontentloaded')
})

test.afterAll(async () => {
  if (h) await invoke(h.page, 'program:clear').catch(() => undefined)
  await h?.close()
})

/* ------------------------------------------------------------- the ruler */

/** The study's frame on the 1920-wide canvas. */
const S = 1.5
const custom = (curve: [number, number, number, number]): Pick<MotionStep, 'ease' | 'curve'> => ({ ease: 'custom', curve })

/**
 * The measured lower third, rebuilt: each element's place in the source
 * frame, the step it is drawn with (its curve fitted to the measurement), and
 * where the measured graphic's moving edge was at each moment (ms, px).
 */
const LT = {
  panel: {
    rect: { x: 220 * S, y: 536 * S, w: 817 * S, h: 152 * S },
    step: { effect: 'wipe', side: 'left', delay: 200, duration: 1000, ...custom([0.15, 0.25, 0, 0.85]) } as MotionStep,
    // Its right edge, from x 220 to 1037.
    from: 220,
    to: 1037,
    seen: [[360, 623], [480, 785], [560, 831], [760, 943], [960, 1001], [1160, 1030], [1300, 1037]]
  },
  runner: {
    rect: { x: 240 * S, y: 536 * S, w: 728 * S, h: 152 * S },
    step: { effect: 'wipe', side: 'left', delay: 0, duration: 680, trail: 65, ...custom([0.1, 0, 0.2, 0.8]) } as MotionStep,
    from: 240,
    to: 968,
    // Its leading edge, and its trailing edge (the tail).
    seen: [[40, 284], [120, 469], [200, 623], [320, 753], [440, 856], [560, 927], [640, 959], [720, 967]],
    tail: [[120, 319], [200, 508], [320, 696], [440, 816], [560, 904], [640, 936]]
  },
  tag: {
    rect: { x: 213 * S, y: 474 * S, w: 179 * S, h: 59 * S },
    step: { effect: 'slide', side: 'bottom', delay: 1000, duration: 720, clip: true, ...custom([0.05, 0, 0.05, 0.8]) } as MotionStep,
    // Its top, rising from behind the panel's edge at y 533.
    from: 533,
    to: 474,
    seen: [[1040, 524], [1080, 513], [1160, 503], [1240, 495], [1320, 488], [1400, 483], [1520, 479], [1600, 476], [1720, 474]]
  },
  divider: {
    rect: { x: 205 * S, y: 536 * S, w: 13 * S, h: 163 * S },
    step: { effect: 'grow', side: 'bottom', delay: 660, duration: 620, ...custom([0.05, 0.15, 0.05, 0.95]) } as MotionStep,
    from: 699,
    to: 536,
    seen: [[680, 673], [760, 612], [840, 584], [920, 564], [1040, 548], [1160, 540], [1320, 536]]
  },
  logoBox: {
    rect: { x: 50 * S, y: 536 * S, w: 147 * S, h: 152 * S },
    step: { effect: 'grow', side: 'bottom-right', delay: 760, duration: 700, ...custom([0.1, 0.85, 0.55, 0.95]) } as MotionStep,
    from: 688,
    to: 536,
    seen: [[800, 643], [880, 600], [1000, 570], [1080, 557], [1400, 538]]
  },
  square: {
    rect: { x: 205 * S, y: 685 * S, w: 14 * S, h: 14 * S },
    step: { effect: 'slide', side: 'right', distance: 283 * S, delay: 0, duration: 640, ...custom([0.15, 0.3, 0.1, 0.9]) } as MotionStep,
    // Its left edge, sliding in from x 488 to dock at 205.
    from: 488,
    to: 205,
    seen: [[40, 442], [120, 342], [200, 289], [320, 247], [440, 224], [560, 211], [680, 205]]
  }
} as const

/** The logo in its box: uncovered by the box's corner as it grows, and settling from 70% to its size. */
const LOGO_RECT = { x: 70 * S, y: 552 * S, w: 107 * S, h: 120 * S }
const LOGO_STEPS: MotionStep[] = [
  { ...LT.logoBox.step, effect: 'wipe' },
  { effect: 'scale', side: 'center', size: 0.7, delay: 1000, duration: 600, ease: 'smooth' }
]

const ID = (name: string): string => `${P}-lt-${name}`

/** A CSS cubic-bezier at x (0–1): what the screen should draw. */
const bezier = (c: readonly number[], x: number): number => {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const at = (p1: number, p2: number, s: number): number => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2
    if (at(c[0], c[2], m) < x) lo = m
    else hi = m
  }
  return at(c[1], c[3], (lo + hi) / 2)
}
const planned = (step: MotionStep, t: number, lag = 0): number => bezier(step.curve!, (t - step.delay - lag) / step.duration)

/** Every element's moving edge as drawn at `t` ms after the lower third came up, in source pixels. */
interface Drawn {
  panel: number
  runner: number
  runnerTail: number
  tag: number
  divider: number
  logoBox: number
  logoClipTop: number
  logoScale: number
  square: number
}

const drawnAt = (t: number): Promise<Drawn> =>
  screen.evaluate(
    ([at, prefix, s]) => {
      const wrap = (name: string): HTMLElement => document.querySelector<HTMLElement>(`[data-slide-layer="${prefix}-lt-${name}"]`)!
      const root = wrap('panel').parentElement!.getBoundingClientRect()
      const unit = root.width / 1920
      // Every animation in the lower third stopped at the same moment of its build.
      for (const name of ['panel', 'runner', 'tag', 'divider', 'logo-box', 'logo', 'square']) {
        for (const a of wrap(name).getAnimations({ subtree: true })) {
          a.pause()
          a.currentTime = at
        }
      }
      const box = (name: string, i: number): HTMLElement => wrap(name).querySelector<HTMLElement>(`[data-motion-box="${i}"]`)!
      /** A box's clip as it is drawn: top, right, bottom, left, in screen pixels. */
      const insets = (el: HTMLElement): number[] => {
        const v = getComputedStyle(el).clipPath
        if (!v || v === 'none') return [0, 0, 0, 0]
        const body = v.slice(v.indexOf('(') + 1, v.lastIndexOf(')')).split(' round ')[0]
        const tokens: string[] = []
        let depth = 0
        let cur = ''
        for (const ch of body) {
          if (ch === '(') depth++
          if (ch === ')') depth--
          if (ch === ' ' && depth === 0) {
            if (cur) tokens.push(cur)
            cur = ''
          } else cur += ch
        }
        if (cur) tokens.push(cur)
        const [top, right = top, bottom = top, left = right] = tokens
        const px = (tok: string, size: number): number => {
          let sum = 0
          for (const m of tok.matchAll(/([+-])?\s*(-?[\d.]+(?:e-?\d+)?)(%|px)/g)) {
            const n = parseFloat(m[2]) * (m[1] === '-' ? -1 : 1)
            sum += m[3] === '%' ? (n / 100) * size : n
          }
          return sum
        }
        return [px(top, el.offsetHeight), px(right, el.offsetWidth), px(bottom, el.offsetHeight), px(left, el.offsetWidth)]
      }
      const src = (screenPx: number): number => screenPx / unit / (s as number)
      const panel = box('panel', 0)
      const head = box('runner', 0)
      const tail = box('runner', 1)
      const logoWipe = box('logo', 0)
      const logoScale = box('logo', 1)
      const rectOf = (el: HTMLElement): DOMRect => el.getBoundingClientRect()
      const result = {
        panel: src(rectOf(wrap('panel')).left - root.left + panel.offsetWidth - insets(panel)[1]),
        runner: src(rectOf(wrap('runner')).left - root.left + head.offsetWidth - insets(head)[1]),
        runnerTail: src(rectOf(wrap('runner')).left - root.left + insets(tail)[3]),
        tag: src(rectOf(box('tag', 0)).top - root.top),
        divider: src(rectOf(box('divider', 0)).top - root.top),
        logoBox: src(rectOf(box('logo-box', 0)).top - root.top),
        logoClipTop: insets(logoWipe)[0] / logoWipe.offsetHeight,
        logoScale: rectOf(logoScale).width / logoScale.offsetWidth,
        square: src(rectOf(box('square', 0)).left - root.left)
      }
      return result
    },
    [t, P, S] as const
  )

test('a lower third built from a measured broadcast one draws exactly its curves, and lands where the measured graphic was', async () => {
  test.setTimeout(60_000)
  const layers: Layer[] = [
    bar(ID('runner'), 'Runner', LT.runner.rect, { in: [LT.runner.step] }, '#1a0f0f'),
    bar(ID('panel'), 'Panel', LT.panel.rect, { in: [LT.panel.step] }, '#3a0a0c'),
    bar(ID('tag'), 'Tag', LT.tag.rect, { in: [LT.tag.step] }, '#f4f4f4'),
    bar(ID('divider'), 'Divider', LT.divider.rect, { in: [LT.divider.step] }, '#ffffff'),
    bar(ID('logo-box'), 'Logo box', LT.logoBox.rect, { in: [LT.logoBox.step] }, '#3a0a0c'),
    bar(ID('logo'), 'Logo', LOGO_RECT, { in: LOGO_STEPS }, '#d4a017'),
    bar(ID('square'), 'Square', LT.square.rect, { in: [LT.square.step] }, '#ffffff')
  ]
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await show(slideOf(`${P}-lt`, layers))
  await expect.poll(() => present(ID('square')), { timeout: 5000 }).toBe(true)
  // Each step in a box of its own: the runner's tail in one more; the logo's corner and its settle nested.
  expect(await screen.evaluate((id) => document.querySelectorAll(`[data-slide-layer="${id}"] [data-motion-box]`).length, ID('runner'))).toBe(2)
  expect(await screen.evaluate((id) => document.querySelectorAll(`[data-slide-layer="${id}"] [data-motion-box]`).length, ID('logo'))).toBe(2)
  // The tag is kept inside its own box, so it rises from behind the panel's edge.
  expect(await screen.evaluate((id) => getComputedStyle(document.querySelector(`[data-slide-layer="${id}"]`)!).overflow, ID('tag'))).toBe('hidden')

  const moments = [...new Set(Object.values(LT).flatMap((e) => [...e.seen, ...('tail' in e ? e.tail : [])].map(([t]) => t)))].sort((a, b) => a - b)
  const errors: Record<string, number[]> = {}
  const off = (what: string, travel: number, drawn: number, measured: number): void => {
    ;(errors[what] ??= []).push(Math.abs(drawn - measured) / travel)
  }
  for (const t of moments) {
    const d = await drawnAt(t)
    // The instrument: what the screen draws is the curve set, to half a percent of the travel.
    const exact = (what: string, drawn: number, from: number, to: number, p: number): void => {
      const want = from + (to - from) * p
      expect(Math.abs(drawn - want), `${what} at ${t} ms: drawn ${drawn.toFixed(1)}, set ${want.toFixed(1)}`).toBeLessThanOrEqual(Math.max(0.6, Math.abs(to - from) * 0.005))
    }
    exact('panel edge', d.panel, LT.panel.from, LT.panel.to, planned(LT.panel.step, t))
    exact('runner edge', d.runner, LT.runner.from, LT.runner.to, planned(LT.runner.step, t))
    exact('runner tail', d.runnerTail, LT.runner.from, LT.runner.to, planned(LT.runner.step, t, LT.runner.step.trail))
    exact('tag top', d.tag, LT.tag.from, LT.tag.to, planned(LT.tag.step, t))
    exact('divider top', d.divider, LT.divider.from, LT.divider.to, planned(LT.divider.step, t))
    exact('logo box top', d.logoBox, LT.logoBox.from, LT.logoBox.to, planned(LT.logoBox.step, t))
    exact('square left', d.square, LT.square.from, LT.square.to, planned(LT.square.step, t))
    // The logo: uncovered from the box's corner on the box's clock, and settling from 70% on its own.
    expect(Math.abs(d.logoClipTop - (1 - planned(LT.logoBox.step, t))), `logo uncovered at ${t} ms`).toBeLessThan(0.006)
    const settle = LOGO_STEPS[1]
    const settled = t <= settle.delay ? 0 : t >= settle.delay + settle.duration ? 1 : bezier([0.33, 1, 0.68, 1], (t - settle.delay) / settle.duration)
    expect(Math.abs(d.logoScale - (0.7 + 0.3 * settled)), `logo size at ${t} ms`).toBeLessThan(0.006)

    // Against the measured graphic.
    const at = (seen: readonly (readonly number[])[]): number | undefined => seen.find(([ms]) => ms === t)?.[1]
    const m = {
      panel: at(LT.panel.seen),
      runner: at(LT.runner.seen),
      runnerTail: at(LT.runner.tail),
      tag: at(LT.tag.seen),
      divider: at(LT.divider.seen),
      logoBox: at(LT.logoBox.seen),
      square: at(LT.square.seen)
    }
    if (m.panel !== undefined) off('panel', 817, d.panel, m.panel)
    if (m.runner !== undefined) off('runner', 728, d.runner, m.runner)
    if (m.runnerTail !== undefined) off('runner tail', 728, d.runnerTail, m.runnerTail)
    if (m.tag !== undefined) off('tag', 59, d.tag, m.tag)
    if (m.divider !== undefined) off('divider', 163, d.divider, m.divider)
    if (m.logoBox !== undefined) off('logo box', 152, d.logoBox, m.logoBox)
    if (m.square !== undefined) off('square', 283, d.square, m.square)
  }
  const report = Object.entries(errors).map(([what, e]) => `${what} ${(Math.max(...e) * 100).toFixed(1)}%`)
  console.log(`[176] largest gap to the measured lower third, of each element's travel: ${report.join(', ')}`)
  // The measurement is good to a frame: each element lands within 4% of its travel at every measured moment.
  for (const [what, e] of Object.entries(errors)) expect(Math.max(...e), `${what} strays from the measured graphic`).toBeLessThanOrEqual(0.04)

  // Let go, it plays out and rests where it was set.
  await screen.evaluate((prefix) => {
    for (const el of document.querySelectorAll(`[data-slide-layer^="${prefix}-lt-"]`)) for (const a of el.getAnimations({ subtree: true })) a.finish()
  }, P)
  const rest = await drawnAt(2000)
  // To a screen pixel: a box's offsetWidth is whole pixels, and on a small screen one of them is several of the source's.
  const pixel = await screen.evaluate(
    ([prefix, s]) => 1920 / document.querySelector(`[data-slide-layer="${prefix}-lt-panel"]`)!.parentElement!.getBoundingClientRect().width / (s as number),
    [P, S] as const
  )
  expect(Math.abs(rest.panel - 1037), 'the panel does not rest where it was set').toBeLessThanOrEqual(Math.max(0.5, pixel))
  expect(Math.abs(rest.tag - 474), 'the tag does not rest where it was set').toBeLessThanOrEqual(Math.max(0.5, pixel))
  expect(rest.logoScale).toBeCloseTo(1, 2)
})

/* ----------------------------------------------------------------- loops */

test('a loop runs once the entrance is over, and a shine sweeps a bright copy of the layer', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  await show(
    slideOf(`${P}-loop`, [
      bar(`${P}-pulse`, 'Pulse', { x: 100, y: 100, w: 400, h: 200 }, { in: [{ effect: 'fade', delay: 100, duration: 300, ease: 'smooth' }], loop: { effect: 'pulse', period: 1000 } }),
      bar(`${P}-shine`, 'Shine', { x: 600, y: 100, w: 400, h: 200 }, { loop: { effect: 'shine', period: 2500 } })
    ])
  )
  await expect.poll(() => present(`${P}-shine`), { timeout: 5000 }).toBe(true)
  const pulse = await runningIn(`[data-slide-layer="${P}-pulse"] [data-motion-loop="pulse"]`)
  expect(pulse.find((a) => a.name === 'mo-loop-pulse')).toMatchObject({ delay: 400, duration: 1000, iterations: Infinity })
  expect(await screen.evaluate((id) => document.querySelector(`[data-slide-layer="${id}"] [data-motion-shine]`) !== null, `${P}-shine`)).toBe(true)
  const shine = await runningIn(`[data-slide-layer="${P}-shine"] [data-motion-shine]`)
  expect(shine.find((a) => a.name === 'mo-loop-shine')).toMatchObject({ duration: 2500, iterations: Infinity, easing: 'linear' })
})

/* ------------------------------------------------------------- new words */

test('new words in a box that stays up cross-fade without the box building again, or leave by its exit as the new ones come in', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  const id = `${P}-say`
  const fade: LayerMotion = { in: [{ effect: 'wipe', side: 'left', delay: 0, duration: 300, ease: 'smooth' }], out: [{ effect: 'fade', delay: 0, duration: 250, ease: 'smooth' }], change: 'fade' }
  await show(slideOf(`${P}-w1`, [words(id, 'First line', fade)]))
  await expect.poll(() => screen.evaluate((l) => document.querySelector(`[data-slide-layer="${l}"]`)?.textContent ?? '', id), { timeout: 5000 }).toContain('First line')
  await screen.waitForTimeout(500)

  // Cross-fade: the old words fading out over the new, and the box's own wipe not played again.
  await listen()
  await show(slideOf(`${P}-w2`, [words(id, 'Second line', fade)]))
  await expect
    .poll(() => screen.evaluate((l) => document.querySelector(`[data-slide-layer="${l}"] [data-words-out]`)?.textContent ?? '', id), { timeout: 3000, intervals: [20] })
    .toContain('First line')
  expect(await screen.evaluate((l) => document.querySelector(`[data-slide-layer="${l}"] [data-words-in]`)?.textContent ?? '', id)).toContain('Second line')
  await screen.waitForTimeout(600)
  const crossed = (await started()).filter((a) => a.layer === id)
  expect(crossed.map((a) => a.name)).toContain('mo-words-in')
  expect(crossed.map((a) => a.name), 'the box built in again for a cross-fade').not.toContain('mo-wipe-left')
  expect(await screen.evaluate((l) => document.querySelector(`[data-slide-layer="${l}"] [data-words-out]`) === null, id), 'the old words stayed').toBe(true)

  // Exit, then entrance: the old words go by the box's exit, the new come by its entrance.
  const again: LayerMotion = { ...fade, change: 'again' }
  await show(slideOf(`${P}-w3`, [words(id, 'Second line', again)]))
  await screen.waitForTimeout(400)
  await listen()
  await show(slideOf(`${P}-w4`, [words(id, 'Third line', again)]))
  await expect.poll(async () => (await started()).filter((a) => a.layer === id).map((a) => `${a.name}${a.out ? ' out' : ''}`), { timeout: 3000 }).toEqual(
    expect.arrayContaining(['mo-fade out', 'mo-wipe-left'])
  )
  await screen.waitForTimeout(600)
  expect(await screen.evaluate((l) => document.querySelector(`[data-slide-layer="${l}"]`)?.textContent ?? '', id)).toBe('Third line')
})

/* ----------------------------------------------------------- build again */

test('a layer set to build again plays its entrance on every slide; one that is not stays up', async () => {
  await invoke(h.page, 'program:clear')
  await screen.waitForTimeout(300)
  const wipe: MotionStep = { effect: 'wipe', side: 'left', delay: 0, duration: 300, ease: 'smooth' }
  const layers = (n: number): Layer[] => [
    bar(`${P}-again`, 'Again', { x: 0, y: 880, w: 1920, h: 100 }, { in: [wipe], again: true }),
    bar(`${P}-stays`, 'Stays', { x: 0, y: 0, w: 1920, h: 100 }, { in: [wipe] }),
    words(`${P}-n${n}`, `Slide ${n}`)
  ]
  await show(slideOf(`${P}-b1`, layers(1)))
  await expect.poll(() => present(`${P}-again`), { timeout: 5000 }).toBe(true)
  await screen.waitForTimeout(500)
  await listen()
  await show(slideOf(`${P}-b2`, layers(2)))
  await expect.poll(async () => (await started()).some((a) => a.layer === `${P}-again` && a.name === 'mo-wipe-left'), { timeout: 3000 }).toBe(true)
  await screen.waitForTimeout(400)
  expect((await started()).some((a) => a.layer === `${P}-stays` && a.name === 'mo-wipe-left'), 'the bar that stays up built in again').toBe(false)
})

/* ------------------------------------------------------------ look change */

const theme = (id: string, name: string, panel: Layer['rect'], move?: Theme['move']): Theme => ({
  id,
  name,
  system: false,
  active: true,
  background: { type: 'none', value: '' },
  textStyle: defaultTextStyle({ fontSize: 72, color: '#ffffff' }),
  textRect: { x: 160, y: 300, w: 1600, h: 300 },
  layers: [bar(`${id}-panel`, 'Panel', panel)],
  sampleText: 'Words',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...(move !== undefined ? { move } : {})
})

test('a layer two looks share moves into its new place at the arriving look’s pace', async () => {
  const full = theme(`${P}-full`, `${P} Full`, { x: 0, y: 0, w: 1920, h: 1080 })
  const beside = theme(`${P}-beside`, `${P} Beside`, { x: 960, y: 0, w: 960, h: 1080 }, { duration: 400, ease: 'linear' })
  await invoke(h.page, 'library:saveTheme', full)
  await invoke(h.page, 'library:saveTheme', beside)
  await invoke(h.page, 'program:clear')
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: full.id })
  await screen.waitForTimeout(300)
  await show(slideOf(`${P}-look`, [words(`${P}-look-w`, 'Seek first')]))
  await expect.poll(() => present(`${full.id}-panel`), { timeout: 5000 }).toBe(true)
  await screen.waitForTimeout(400)
  await screen.evaluate((id) => {
    ;(document.querySelector(`[data-slide-layer="${id}"]`) as HTMLElement & { __176?: boolean }).__176 = true
  }, `${full.id}-panel`)

  const moveOf = (id: string): Promise<Running | undefined> =>
    screen.evaluate((l) => {
      const a = document.querySelector(`[data-slide-layer="${l}"]`)?.getAnimations().find((x) => x.id === 'look-move')
      if (!a) return undefined
      const t = (a.effect as KeyframeEffect).getTiming()
      return { name: a.id, delay: Number(t.delay), duration: Number(t.duration), iterations: Number(t.iterations), easing: String(t.easing) }
    }, id)

  // To the beside look: the same panel, moved at its pace.
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: beside.id })
  await expect.poll(() => moveOf(`${beside.id}-panel`), { timeout: 3000, intervals: [20] }).toMatchObject({ duration: 400, easing: 'linear' })
  expect(
    await screen.evaluate((id) => (document.querySelector(`[data-slide-layer="${id}"]`) as HTMLElement & { __176?: boolean }).__176 === true, `${beside.id}-panel`),
    'the panel was made again rather than moved'
  ).toBe(true)

  // Back to the full look, which says nothing: the usual broadcast box move.
  await screen.waitForTimeout(500)
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: full.id })
  await expect.poll(() => moveOf(`${full.id}-panel`), { timeout: 3000, intervals: [20] }).toMatchObject({ duration: 670, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' })
  await invoke(h.page, 'program:updateOutput', output.id, { themeId: null })
})

/* ---------------------------------------------------------- the editor */

/** Calls one of the store's actions in the operator's window. */
const store = (fn: string, ...args: unknown[]): Promise<unknown> =>
  h.page.evaluate(
    async ([name, rest]) => {
      const st = (window as unknown as { __STORE__: { getState: () => Record<string, (...a: unknown[]) => unknown> } }).__STORE__.getState()
      return await st[name as string](...(rest as unknown[]))
    },
    [fn, args] as const
  )

test('the theme editor’s Animations panel builds it: effects added together, a tail, inside its box, a loop, build again, and the look change', async () => {
  test.setTimeout(90_000)
  const id = `${P}-edit`
  await invoke(h.page, 'library:saveTheme', theme(id, `${P} Edit`, { x: 100, y: 800, w: 900, h: 180 }))
  const saved = async (): Promise<Theme> => (await invoke<{ themes?: Theme[] }>(h.page, 'library:parts', ['themes'], null)).themes!.find((t) => t.id === id)!
  await store('refreshLibrary')
  await store('openThemeEditor', id)
  await h.page.getByRole('button', { name: 'Animations', exact: true }).click()
  const panel = h.page.locator('[data-motion-panel]')
  await expect(panel).toBeVisible()
  await panel.locator('[role="option"]').filter({ hasText: 'Panel' }).click()

  // A wipe from the left with a tail behind it, kept inside its box, and a scale played with it.
  await h.page.getByTitle('Entrance for Panel', { exact: true }).selectOption({ label: 'Wipe' })
  await expect(panel.getByLabel('Entrance from', { exact: true })).toHaveValue('left')
  const tail = panel.getByLabel('Entrance tail', { exact: true })
  await tail.fill('120')
  await tail.press('Enter')
  await panel.getByLabel('Entrance inside its box', { exact: true }).check()
  await panel.getByRole('button', { name: '+ Add entrance effect' }).click()
  const second = panel.getByLabel('Entrance 2 effect', { exact: true })
  await expect(second).toHaveValue('fade')
  await second.selectOption({ label: 'Scale' })
  // Each new effect starts on the first one's clock.
  await expect(panel.getByLabel('Entrance 2 duration', { exact: true })).toHaveValue('600')
  // An effect after the first can be taken off again.
  await panel.getByRole('button', { name: '+ Add entrance effect' }).click()
  await expect(panel.getByLabel('Entrance 3 effect', { exact: true })).toHaveValue('fade')
  await panel.getByRole('button', { name: 'Remove Entrance 3' }).click()
  await expect(panel.getByLabel('Entrance 3 effect', { exact: true })).toHaveCount(0)
  await expect(second).toHaveValue('scale')
  // While up, and on every slide.
  await panel.getByLabel('While up', { exact: true }).selectOption({ label: 'Pulse' })
  await panel.getByLabel('Build again on each slide', { exact: true }).check()

  // The look change is the theme's own, saved at once.
  const duration = panel.getByLabel('Look change duration', { exact: true })
  await expect(duration).toHaveValue('670')
  await duration.fill('400')
  await duration.press('Enter')
  await panel.getByLabel('Look change ease', { exact: true }).selectOption({ label: 'Linear' })
  await expect.poll(async () => (await saved()).move).toEqual({ duration: 400, ease: 'linear' })

  await saveNow(h.page)
  await expect
    .poll(async () => (await saved()).layers.find((l) => l.name === 'Panel')?.motion, { timeout: 5000 })
    .toMatchObject({
      in: [
        { effect: 'wipe', side: 'left', trail: 120, clip: true, delay: 0, duration: 600 },
        { effect: 'scale', delay: 0, duration: 600 }
      ],
      loop: { effect: 'pulse', period: 2000 },
      again: true
    })
  // The editor's own Save keeps the look change saved before it.
  expect((await saved()).move).toEqual({ duration: 400, ease: 'linear' })
  await store('setOverlay', { editorOpen: false, mediaModal: null })
})

/* ------------------------------------------------------------ a prop goes */

test('a prop that comes down plays an exit that is its entrance played back, rather than cutting', async () => {
  await invoke(h.page, 'program:clear')
  const id = `${P}-prop`
  const layer = `${id}-bar`
  const now = Date.now()
  // A wipe in and the same wipe out: the one browser animation, finished as it went up, has to play again backwards.
  const same: LayerMotion = {
    in: [{ effect: 'wipe', side: 'left', delay: 0, duration: 300, ease: 'smooth' }],
    out: [{ effect: 'wipe', side: 'left', delay: 0, duration: 600, ease: 'linear' }]
  }
  await invoke(h.page, 'props:save', { id, name: 'E2E 176 prop', createdAt: now, updatedAt: now, slide: slideOf(`${id}-slide`, [bar(layer, 'Bar', { x: 100, y: 800, w: 800, h: 200 }, same)]) })
  await invoke(h.page, 'program:showProp', id)
  await expect.poll(() => present(layer), { timeout: 5000 }).toBe(true)
  await screen.waitForTimeout(700)

  await invoke(h.page, 'program:hideProp', id)
  await expect.poll(() => screen.evaluate((pid) => document.querySelector(`[data-program-prop="${pid}"][data-leaving]`) !== null, id), { timeout: 3000, intervals: [20] }).toBe(true)
  await screen.waitForTimeout(150)
  const going = await screen.evaluate((l) => {
    const box = document.querySelector<HTMLElement>(`[data-slide-layer="${l}"] [data-motion-box="0"]`)
    if (!box) return null
    const a = box.getAnimations()[0]
    return { state: a?.playState, direction: (a?.effect as KeyframeEffect | undefined)?.getTiming().direction, clip: getComputedStyle(box).clipPath }
  }, layer)
  expect(going, 'the prop was gone at once').not.toBeNull()
  expect(going!.state, 'the exit did not play').toBe('running')
  expect(going!.direction).toBe('reverse')
  expect(going!.clip, 'the bar was cut rather than wiped away').not.toMatch(/100%/)
  await expect.poll(() => present(layer), { timeout: 3000 }).toBe(false)
})

test('a prop layer with no exit of its own goes as its entrance left it: a runner its tail took away does not come back', async () => {
  await invoke(h.page, 'program:clear')
  const id = `${P}-runner-prop`
  const runner = `${id}-runner`
  const now = Date.now()
  // The runner sweeps across and its tail takes it away; the panel beside it has an exit, so the prop moves by itself.
  const sweep: LayerMotion = { in: [{ effect: 'wipe', side: 'left', delay: 0, duration: 300, ease: 'linear', trail: 100 }] }
  const panel: LayerMotion = { in: [{ effect: 'fade', delay: 0, duration: 200, ease: 'linear' }], out: [{ effect: 'slide', side: 'left', delay: 0, duration: 600, ease: 'linear' }] }
  await invoke(h.page, 'props:save', {
    id,
    name: 'E2E 176 runner prop',
    createdAt: now,
    updatedAt: now,
    slide: slideOf(`${id}-slide`, [bar(runner, 'Runner', { x: 100, y: 800, w: 800, h: 200 }, sweep), bar(`${id}-panel`, 'Panel', { x: 100, y: 500, w: 800, h: 200 }, panel)])
  })
  await invoke(h.page, 'program:showProp', id)
  await expect.poll(() => present(runner), { timeout: 5000 }).toBe(true)
  await screen.waitForTimeout(700)
  const tailClip = (): Promise<string | null> =>
    screen.evaluate((l) => {
      const tail = document.querySelector<HTMLElement>(`[data-slide-layer="${l}"] [data-motion-box="1"]`)
      return tail ? getComputedStyle(tail).clipPath : null
    }, runner)
  expect(await tailClip(), 'the runner was not taken away by its tail').toMatch(/100%/)

  await invoke(h.page, 'program:hideProp', id)
  await expect.poll(() => screen.evaluate((pid) => document.querySelector(`[data-program-prop="${pid}"][data-leaving]`) !== null, id), { timeout: 3000, intervals: [20] }).toBe(true)
  await screen.waitForTimeout(100)
  expect(await tailClip(), 'the runner came back whole as the prop went').toMatch(/100%/)
  await expect.poll(() => present(runner), { timeout: 3000 }).toBe(false)
})
