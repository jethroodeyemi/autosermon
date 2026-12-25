/**
 * The switcher's picture (shared/switcher-picture.ts): the CSS each wipe,
 * pattern key and transition is drawn with, read back point by point, so a
 * wipe that starts with a line of the new picture showing, or ends with a
 * corner of the old one left, fails here.
 */
import { describe, expect, it } from 'vitest'
import { DVE_MOVES, WIPE_PATTERNS, defaultDsk, defaultKey, defaultPanel, defaultSuper, type SwitcherView, type WipePattern } from '../../src/shared/switcher'
import { boxRect, fadeAmount, onAirShares, patternHole, pictureAt, pictureMoves, slidesScreen, transitionAt, transitionPosition, wipeAt, type PictureCss } from '../../src/shared/switcher-picture'
import type { Output } from '../../src/shared/types'

const W = 1920
const H = 1080

/* ---------------------------------------------------------- reading CSS */

const numbers = (s: string): number[] => (s.match(/-?\d+(\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number)

/** Whether a point is inside a clip-path, as the browser cuts it. */
const clipped = (clip: string, x: number, y: number): boolean => {
  const n = numbers(clip)
  // Edges are not inside: a shape with no width shows nothing.
  if (clip.startsWith('inset(')) return y > n[0] && x < W - n[1] && y < H - n[2] && x > n[3]
  if (clip.startsWith('circle(')) return Math.hypot(x - n[1], y - n[2]) < n[0]
  if (clip.startsWith('polygon(')) return inPolygon(n, x, y)
  if (clip.startsWith('path(')) {
    return clip
      .split('M')
      .slice(1)
      .some((part) => {
        const [px, py, a, b] = numbers(part)
        return x >= px && x <= px + a && y >= py && y <= py + b
      })
  }
  throw new Error(`not a clip-path this reads: ${clip}`)
}

const inPolygon = (n: number[], x: number, y: number): boolean => {
  let inside = false
  for (let i = 0, j = n.length - 2; i < n.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [n[i], n[i + 1], n[j], n[j + 1]]
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside
}

/** One mask's alpha at a point, as CSS draws a gradient: from its first stop to its last along its line. */
const alphaOf = (mask: string, x: number, y: number): number => {
  if (mask === 'linear-gradient(#000, #000)') return 1
  const n = numbers(mask.replace(/#000/g, ''))
  const along = (at: number, from: number, to: number): number => (at <= from ? 1 : at >= to ? 0 : 1 - (at - from) / (to - from))
  if (mask.startsWith('radial-gradient(')) return along(Math.hypot(x - n[0], y - n[1]), n[2], n[3])
  const angle = (n[0] * Math.PI) / 180
  const [ux, uy] = [Math.sin(angle), -Math.cos(angle)]
  const line = Math.abs(W * ux) + Math.abs(H * uy)
  return along((x - W / 2) * ux + (y - H / 2) * uy + line / 2, n[1], n[2])
}

const splitMasks = (list: string): string[] => {
  const out: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === '(') depth += 1
    else if (list[i] === ')') depth -= 1
    else if (list[i] === ',' && depth === 0) {
      out.push(list.slice(from, i).trim())
      from = i + 1
    }
  }
  return [...out, list.slice(from).trim()]
}

/** How much of a picture shows at a point, 0 to 1. */
const shown = (css: PictureCss, x: number, y: number): number => {
  if (css.clipPath) return clipped(css.clipPath, x, y) ? 1 : 0
  if (!css.maskImage) return 1
  const alphas = splitMasks(css.maskImage).map((m) => alphaOf(m, x, y))
  const how = (css.maskComposite ?? '').split(',').map((c) => c.trim())
  // Bottom up, each combined with what is under it, as mask-composite has it.
  let below = alphas[alphas.length - 1]
  for (let i = alphas.length - 2; i >= 0; i -= 1) {
    const a = alphas[i]
    below = how[i] === 'exclude' ? a * (1 - below) + below * (1 - a) : a * below
  }
  return below
}

const points: Array<[number, number]> = []
for (let i = 0; i <= 12; i += 1) for (let j = 0; j <= 8; j += 1) points.push([1 + ((W - 2) * i) / 12, 1 + ((H - 2) * j) / 8])

const wipe = (pattern: WipePattern, over: Partial<Parameters<typeof wipeAt>[0]> = {}): Parameters<typeof wipeAt>[0] => ({ pattern, softness: 0, border: 0, x: 0.5, y: 0.5, ...over })

/* ---------------------------------------------------------------- wipes */

describe('a wipe', () => {
  it.each(WIPE_PATTERNS.map((p) => p.id))('%s: nothing at the start, everything at the end, and only ever more between', (pattern) => {
    for (const over of [{}, { softness: 0.15 }, { border: 0.03 }, { softness: 0.1, border: 0.02 }, { x: 0.2, y: 0.8 }]) {
      const at = (p: number, x: number, y: number): number => shown(wipeAt(wipe(pattern, over), p, W, H).picture, x, y)
      for (const [x, y] of points) {
        expect(at(0, x, y), `${pattern} at 0, ${x},${y}`).toBeLessThan(0.01)
        expect(at(1, x, y), `${pattern} at 1, ${x},${y}`).toBeGreaterThan(0.99)
        let was = 0
        for (let p = 0.1; p < 1; p += 0.1) {
          const now = at(p, x, y)
          expect(now, `${pattern} at ${p}, ${x},${y}`).toBeGreaterThanOrEqual(was - 0.001)
          was = now
        }
      }
    }
  })

  it('left to right, half way: the left half', () => {
    const { picture, border } = wipeAt(wipe('leftToRight'), 0.5, W, H)
    expect(picture).toEqual({ clipPath: 'inset(0px 960px 0px 0px)' })
    expect(border).toBeNull()
  })

  it('a soft edge is met half way across it by the hard one, and a border runs ahead of the picture', () => {
    const soft = wipeAt(wipe('leftToRight', { softness: 0.1 }), 0.5, W, H).picture
    const edge = 0.5 * (W + 0.1 * W)
    expect(shown(soft, edge - 0.1 * W - 2, 500)).toBeGreaterThan(0.99)
    expect(shown(soft, edge - 0.05 * W, 500)).toBeCloseTo(0.5, 1)
    expect(shown(soft, edge + 2, 500)).toBeLessThan(0.01)

    const { picture, border } = wipeAt(wipe('leftToRight', { border: 0.02 }), 0.5, W, H)
    const reach = numbers(picture.clipPath!)[1] - numbers(border!.clipPath!)[1]
    expect(reach).toBeCloseTo(0.02 * W, 1)
  })

  it('an iris opens from its point', () => {
    const { picture } = wipeAt(wipe('circle', { x: 0.25, y: 0.5 }), 0.2, W, H)
    expect(shown(picture, 0.25 * W, 0.5 * H)).toBe(1)
    expect(shown(picture, 0.75 * W, 0.5 * H)).toBe(0)
  })
})

describe('a pattern key', () => {
  const key = { pattern: 'circle' as WipePattern, size: 0.5, softness: 0, x: 0.5, y: 0.5, invert: false }
  it('shows its shape, or everything round it when inverted', () => {
    expect(shown(patternHole(key, W, H), W / 2, H / 2)).toBe(1)
    expect(shown(patternHole(key, W, H), 5, 5)).toBe(0)
    const inverted = patternHole({ ...key, invert: true }, W, H)
    expect(shown(inverted, W / 2, H / 2)).toBeLessThan(0.01)
    expect(shown(inverted, 5, 5)).toBeGreaterThan(0.99)
    const box = patternHole({ ...key, pattern: 'rectangle', invert: true }, W, H)
    expect(shown(box, W / 2, H / 2)).toBeLessThan(0.01)
    expect(shown(box, W / 2, 5)).toBeGreaterThan(0.99)
  })
})

/* ---------------------------------------------------------- transitions */

const panel = defaultPanel()
const run = { rateMs: 1000, wipe: panel.wipe, dve: panel.dve, sting: null }

describe('a transition', () => {
  it('mixes the picture coming over the one going, and keys with it', () => {
    const at = transitionAt({ ...run, style: 'mix' }, 0.25, W, H)
    expect(at).toMatchObject({ from: {}, to: { opacity: 0.25 }, top: 'to', dip: 0, sting: null, coming: { opacity: 0.25 }, going: { opacity: 0.75 } })
  })

  it('dips to its color and up out of it', () => {
    expect(transitionAt({ ...run, style: 'dip' }, 0.25, W, H)).toMatchObject({ to: null, dip: 0.5 })
    expect(transitionAt({ ...run, style: 'dip' }, 0.5, W, H)).toMatchObject({ from: null, dip: 1 })
    expect(transitionAt({ ...run, style: 'dip' }, 0.75, W, H)).toMatchObject({ from: null, dip: 0.5 })
  })

  it('reversed, a wipe closes on the picture going', () => {
    const back = transitionAt({ ...run, style: 'wipe', wipe: { ...panel.wipe, reverse: true } }, 0.25, W, H)
    expect(back.top).toBe('from')
    expect(back.to).toEqual({})
    // Three quarters of it still there, from the left.
    expect(back.from).toEqual({ clipPath: 'inset(0px 480px 0px 0px)' })
  })

  it.each(DVE_MOVES.map((m) => m.id))('%s starts with one picture whole and ends with the other', (move) => {
    for (const reverse of [false, true]) {
      const t = { ...run, style: 'dve' as const, dve: { move, reverse, flipFlop: false } }
      const start = transitionAt(t, 0, W, H)
      const end = transitionAt(t, 1, W, H)
      const whole = (css: PictureCss | null): boolean => !css?.transform || /^translate\((-?0px), (-?0px)\)$|^scale\(1, 1\)$/.test(css.transform)
      // Away: moved off the picture, or squeezed to nothing.
      const away = (css: PictureCss | null): boolean => /translate\((-?1920px|-?0px), (-?1080px|-?0px)\)/.test(css?.transform ?? '') || /scale\((0\.0001|1), (0\.0001|1)\)/.test(css?.transform ?? '')
      const top = (at: typeof start): 'from' | 'to' => at.top
      expect(whole(start.from), `${move} from at 0`).toBe(true)
      expect(whole(end.to), `${move} to at 1`).toBe(true)
      if (move.startsWith('push')) {
        expect(away(start.to)).toBe(true)
        expect(away(end.from)).toBe(true)
      } else {
        expect(away(top(start) === 'from' ? end.from : start.to)).toBe(true)
      }
    }
  })

  it('pushes the new picture in from the side it moves away from', () => {
    const left = transitionAt({ ...run, style: 'dve', dve: { move: 'pushLeft', reverse: false, flipFlop: false } }, 0.25, W, H)
    expect(left.from).toEqual({ transform: 'translate(-480px, 0px)' })
    expect(left.to).toEqual({ transform: 'translate(1440px, 0px)' })
    const back = transitionAt({ ...run, style: 'dve', dve: { move: 'pushLeft', reverse: true, flipFlop: false } }, 0.25, W, H)
    expect(back.from).toEqual({ transform: 'translate(480px, 0px)' })
    expect(back.to).toEqual({ transform: 'translate(-1440px, 0px)' })
  })

  it('stings: the clip over both, the change under it at its trigger, cut or mixed', () => {
    const sting = { player: 0, durationMs: 2000, triggerMs: 800, mixMs: 0 }
    expect(transitionAt({ ...run, style: 'sting', sting }, 0.39, W, H)).toMatchObject({ to: { opacity: 0 }, sting: 780 })
    expect(transitionAt({ ...run, style: 'sting', sting }, 0.4, W, H)).toMatchObject({ to: { opacity: 1 }, sting: 800 })
    expect(transitionAt({ ...run, style: 'sting', sting: { ...sting, mixMs: 400 } }, 0.5, W, H)).toMatchObject({ to: { opacity: 0.5 } })
  })
})

/* ------------------------------------------------- boxes and what is on */

describe('a box', () => {
  it('sits with its middle where it is put, and a crop takes its side off', () => {
    expect(boxRect({ x: 0.5, y: 0.5, size: 0.5, crop: { left: 0, top: 0, right: 0, bottom: 0 } })).toEqual({
      left: 0.25,
      top: 0.25,
      width: 0.5,
      height: 0.5,
      inner: { left: -0, top: -0, width: 1, height: 1 }
    })
    const half = boxRect({ x: 0.25, y: 0.5, size: 1, crop: { left: 0.25, top: 0, right: 0.25, bottom: 0 } })
    expect(half).toMatchObject({ left: 0, top: 0, width: 0.5, height: 1, inner: { left: -0.5, width: 2 } })
  })
})

const view = (over: Partial<SwitcherView> = {}): Pick<SwitcherView, 'program' | 'preview' | 'transition' | 'keys' | 'super'> => ({
  program: 'cam:a',
  preview: 'cam:b',
  transition: {
    style: 'mix',
    rateMs: 1000,
    active: false,
    position: 0,
    clock: null,
    preview: false,
    next: { background: true, keys: [false, false] },
    dip: 'color:1',
    wipe: panel.wipe,
    dve: panel.dve,
    sting: null
  },
  keys: [{ ...defaultKey(), onAir: false }, { ...defaultKey(), onAir: false }],
  super: null,
  ...over
})

describe('what is on air, for the sound that follows it', () => {
  it('is the program, and across a transition as much of each as shows', () => {
    expect(onAirShares(view(), 0)).toEqual({ 'cam:a': 1 })
    const t = { ...view().transition, active: true, clock: { at: 1000, from: 0, leftMs: 1000 } }
    expect(onAirShares(view({ transition: t }), 1250)).toEqual({ 'cam:a': 0.75, 'cam:b': 0.25 })
    // Run on Preview, nothing on air changes.
    expect(onAirShares(view({ transition: { ...t, preview: true } }), 1250)).toEqual({ 'cam:a': 1 })
  })

  it('is what fills a key that is on, coming on with the transition that brings it', () => {
    const keys = [{ ...defaultKey(), fill: 'cam:c', onAir: true }, { ...defaultKey(), fill: 'cam:d', onAir: false }]
    expect(onAirShares(view({ keys }), 0)).toEqual({ 'cam:a': 1, 'cam:c': 1 })
    const t = { ...view().transition, active: true, position: 0.5, next: { background: false, keys: [false, true] } }
    expect(onAirShares(view({ keys, transition: t }), 0)).toEqual({ 'cam:a': 1, 'cam:c': 1, 'cam:d': 0.5 })
  })

  it('is each source in the super source while that is up', () => {
    const sup = defaultSuper()
    sup.boxes[0] = { ...sup.boxes[0], on: true, source: 'cam:c' }
    sup.boxes[1] = { ...sup.boxes[1], on: false, source: 'cam:d' }
    expect(onAirShares(view({ program: 'super', super: sup }), 0)).toEqual({ super: 1, 'cam:c': 1 })
  })

  it('is the clip a sting plays, for as long as it runs on air', () => {
    const sting = { player: 1, triggerMs: 500, mixMs: 0, mask: false } as unknown as SwitcherView['transition']['sting']
    const t = { ...view().transition, style: 'sting' as const, sting, active: true, clock: { at: 0, from: 0, leftMs: 1000 } }
    expect(onAirShares(view({ transition: t }), 250)).toMatchObject({ 'media:2': 1 })
    expect(onAirShares(view({ transition: { ...t, active: false, clock: null } }), 250)).toEqual({ 'cam:a': 1 })
    // Only the background goes by sting: keys alone come on without it, and Preview is not heard.
    expect(onAirShares(view({ transition: { ...t, next: { background: false, keys: [true, false] } } }), 250)).not.toHaveProperty('media:2')
    expect(onAirShares(view({ transition: { ...t, preview: true } }), 250)).toEqual({ 'cam:a': 1 })
  })
})

describe('the screen the Slides source shows', () => {
  const screen = (id: string, over: Partial<Output> = {}): Output => ({ id, name: id, role: 'audience', enabled: true, ...over }) as Output
  const at = (outputs: Output[], ...keyed: string[]): string | undefined =>
    slidesScreen(outputs, { keys: view().keys, dsks: keyed.map((id) => ({ ...defaultDsk(), fill: `screen:${id}`, onAir: false, tie: false, active: false, clock: null })) })?.id

  it('is the first one that is on and faces the room, never a stage screen or a Live one', () => {
    expect(at([screen('stage', { role: 'stage' }), screen('tv', { role: 'live' }), screen('off', { enabled: false }), screen('main'), screen('side')])).toBe('main')
    expect(at([screen('stage', { role: 'stage' }), screen('tv', { role: 'live' })])).toBeUndefined()
  })

  it('passes a screen that a key lays over the program, and one that is off only while another is on', () => {
    expect(at([screen('lower thirds'), screen('main')], 'lower thirds')).toBe('main')
    expect(at([screen('lower thirds'), screen('main', { enabled: false })], 'lower thirds')).toBe('main')
    // The only screen there is, keyed or not.
    expect(at([screen('main')], 'main')).toBe('main')
  })
})

describe('the whole picture', () => {
  const now = 1500
  const dsk = (over: Partial<SwitcherView['dsks'][number]> = {}): SwitcherView['dsks'][number] => ({ ...defaultDsk(), tie: false, active: false, clock: null, ...over })
  const all = (over: Partial<SwitcherView> = {}): Parameters<typeof pictureAt>[0] => ({
    ...view(),
    dsks: [dsk(), dsk()],
    fade: { black: false, active: false, clock: null, rateMs: 1000 },
    ...over
  })
  const running = (over: Partial<SwitcherView['transition']> = {}): SwitcherView['transition'] => ({
    ...view().transition,
    active: true,
    clock: { at: 1000, from: 0, leftMs: 1000 },
    ...over
  })
  const key = (onAir: boolean): SwitcherView['keys'][number] => ({ ...defaultKey(), onAir })

  it('is the program at rest, with what is keyed over it', () => {
    const p = pictureAt(all({ keys: [key(true), key(false)], dsks: [dsk(), dsk({ onAir: true })] }), 'program', now, W, H)
    expect(p.back).toEqual([{ source: 'cam:a', css: {} }])
    expect(p.keys).toEqual([{ css: {}, moving: false }, null])
    expect(p.dsks).toEqual([0, 1])
    expect(p).toMatchObject({ dip: null, sting: null, border: null, black: 0 })
  })

  it('goes from one bus to the other, the one coming on top', () => {
    const p = pictureAt(all({ transition: running() }), 'program', now, W, H)
    expect(p.back).toEqual([{ source: 'cam:a', css: {} }, { source: 'cam:b', css: { opacity: 0.5 } }])
    // Squeezed away, or closed on: the one going is on top.
    const squeeze = pictureAt(all({ transition: running({ style: 'dve', dve: { move: 'squeezeLeft', reverse: false, flipFlop: false } }) }), 'program', now, W, H)
    expect(squeeze.back.map((b) => b.source)).toEqual(['cam:b', 'cam:a'])
  })

  it('goes through the dip, over the keys that go with it and under those that stay', () => {
    const t = running({ style: 'dip', dip: 'color:2', next: { background: true, keys: [true, false] }, clock: { at: 1300, from: 0, leftMs: 1000 } })
    const p = pictureAt(all({ transition: t, keys: [key(false), key(true)] }), 'program', now, W, H)
    expect(p.back.map((b) => b.source)).toEqual(['cam:a'])
    expect(p.dip).toEqual({ source: 'color:2', opacity: 0.4 })
    expect(p.keys).toEqual([{ css: { opacity: 0 }, moving: true }, { css: {}, moving: false }])
  })

  it('plays the sting from where its clock has it, or holds it where the fader bar is', () => {
    const sting = { player: 1, durationMs: 2000, triggerMs: 1000, mixMs: 0 }
    const run = pictureAt(all({ transition: running({ style: 'sting', sting, clock: { at: 1000, from: 0.25, leftMs: 1500 } }) }), 'program', now, W, H)
    expect(run.sting).toEqual({ player: 1, startedAt: 500, pausedAt: null })
    const held = pictureAt(all({ transition: running({ style: 'sting', sting, clock: null, position: 0.25 }) }), 'program', now, W, H)
    expect(held.sting).toEqual({ player: 1, startedAt: null, pausedAt: 0.5 })
  })

  it('brings a key on alone with a mix, whatever style is set for the background', () => {
    const t = running({ style: 'wipe', next: { background: false, keys: [true, false] } })
    const p = pictureAt(all({ transition: t }), 'program', now, W, H)
    expect(p.back).toEqual([{ source: 'cam:a', css: {} }])
    expect(p.keys[0]).toEqual({ css: { opacity: 0.5 }, moving: true })
    expect(p.border).toBeNull()
  })

  it('takes a tied downstream key with it, and fades one on its own clock', () => {
    const p = pictureAt(all({ transition: running(), dsks: [dsk({ tie: true, onAir: true }), dsk({ onAir: false, clock: { at: 1400, from: 0, leftMs: 1000 } })] }), 'program', now, W, H)
    expect(p.dsks).toEqual([0.5, 0.1])
  })

  it('is black over everything on its way to it, on air only', () => {
    const v = all({ fade: { black: false, active: true, clock: { at: 1000, from: 0, leftMs: 2000 }, rateMs: 2000 }, dsks: [dsk({ onAir: true }), dsk()] })
    expect(pictureAt(v, 'program', now, W, H).black).toBe(0.25)
    expect(pictureAt(v, 'clean', now, W, H)).toMatchObject({ black: 0, dsks: [0, 0] })
    expect(pictureAt(v, 'preview', now, W, H).black).toBe(0)
  })

  it('shows on Preview what the next transition leaves on air', () => {
    const next = { background: true, keys: [true, false] }
    const v = all({ transition: { ...view().transition, next }, keys: [key(true), key(true)], dsks: [dsk({ tie: true }), dsk({ onAir: true })] })
    const p = pictureAt(v, 'preview', now, W, H)
    expect(p.back).toEqual([{ source: 'cam:b', css: {} }])
    // The first key goes with it, the second stays; the tied downstream key comes on, the one that is on is only on air.
    expect(p.keys).toEqual([null, { css: {}, moving: false }])
    expect(p.dsks).toEqual([1, 0])
    // A key alone next: over the picture that stays on air.
    const keyOnly = pictureAt({ ...v, transition: { ...v.transition, next: { background: false, keys: [false, true] } } }, 'preview', now, W, H)
    expect(keyOnly.back).toEqual([{ source: 'cam:a', css: {} }])
    expect(keyOnly.keys).toEqual([{ css: {}, moving: false }, null])
  })

  it('rehearses a transition on Preview and leaves the program alone', () => {
    const v = all({ transition: running({ preview: true }) })
    expect(pictureAt(v, 'program', now, W, H).back).toEqual([{ source: 'cam:a', css: {} }])
    expect(pictureAt(v, 'preview', now, W, H).back).toHaveLength(2)
    expect(pictureMoves(v, 'preview')).toBe(true)
    expect(pictureMoves(v, 'program')).toBe(false)
  })

  it('moves only while a clock runs', () => {
    expect(pictureMoves(all(), 'program')).toBe(false)
    expect(pictureMoves(all({ transition: running() }), 'program')).toBe(true)
    // Held part way by the fader bar: drawn again as it is moved, not each frame.
    expect(pictureMoves(all({ transition: running({ clock: null, position: 0.4 }) }), 'program')).toBe(false)
    expect(pictureMoves(all({ dsks: [dsk({ clock: { at: 0, from: 0, leftMs: 500 } }), dsk()] }), 'program')).toBe(true)
  })
})

describe('clocks', () => {
  it('a run is where the wall clock has it, held at its ends', () => {
    const t = { position: 0.3, clock: { at: 1000, from: 0.5, leftMs: 500 } }
    expect(transitionPosition(t, 1000)).toBe(0.5)
    expect(transitionPosition(t, 1250)).toBe(0.75)
    expect(transitionPosition(t, 9000)).toBe(1)
    expect(transitionPosition({ ...t, clock: null }, 9000)).toBe(0.3)
  })

  it('fades to black, and up out of it', () => {
    const clock = { at: 0, from: 0, leftMs: 1000 }
    expect(fadeAmount({ black: false, active: true, clock, rateMs: 1000 }, 250)).toBe(0.25)
    expect(fadeAmount({ black: true, active: true, clock, rateMs: 1000 }, 250)).toBe(0.75)
    expect(fadeAmount({ black: true, active: false, clock: null, rateMs: 1000 }, 0)).toBe(1)
  })
})
