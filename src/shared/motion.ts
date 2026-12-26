/**
 * How a layer moves on the screens: its entrance as its slide or prop comes
 * up, its exit as it goes, how a text box that stays up takes new words, and
 * how it moves while it is up.
 *
 * An entrance is a set of steps played together, each on its own clock: a
 * lower third's panel wipes across behind a dark runner while a tag rises
 * from behind its top edge, the logo box grows up out of a corner and the
 * logo inside it settles from 70% to its size. Each step is drawn in a box of
 * its own, nested in the next, so steps that move the same way add up (a
 * slide and a scale; two clips cut together) rather than fighting.
 *
 * One set of keyframes (motionKeyframes) is drawn by the app's screens and the
 * browser display, so what the editor plays is what the stream sees.
 *
 * An exit is its steps' keyframes played backwards: a wipe in from the left
 * leaves by wiping to the left, and its ease turns round with it, so it
 * gathers speed as it goes — as a broadcast lower third's build-out does.
 */
import type {
  Layer,
  LayerMotion,
  LookMove,
  MotionChange,
  MotionEase,
  MotionEffect,
  MotionLoop,
  MotionLoopEffect,
  MotionOrder,
  MotionPieces,
  MotionSide,
  MotionStep,
  TextLayer
} from './types'
import { graphemes, lineUnits } from './typesetting'

export type { LayerMotion, LookMove, MotionChange, MotionEase, MotionEffect, MotionLoop, MotionLoopEffect, MotionOrder, MotionPieces, MotionSide, MotionStep }

export const MOTION_EFFECTS: readonly MotionEffect[] = ['fade', 'rise', 'drop', 'slide', 'wipe', 'grow', 'zoom', 'scale', 'pop', 'turn', 'blur', 'flicker']
const EDGES: readonly MotionSide[] = ['left', 'right', 'top', 'bottom']
const CORNERS: readonly MotionSide[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']
export const MOTION_SIDES: readonly MotionSide[] = [...EDGES, 'center', ...CORNERS]
export const MOTION_PIECES: readonly MotionPieces[] = ['box', 'line', 'word', 'letter']
export const MOTION_ORDERS: readonly MotionOrder[] = ['forward', 'backward', 'random', 'middle']
export const MOTION_EASES: readonly MotionEase[] = ['smooth', 'snappy', 'gentle', 'swift', 'bounce', 'linear', 'custom']
export const MOTION_CHANGES: readonly MotionChange[] = ['cut', 'fade', 'again']
export const MOTION_LOOPS: readonly MotionLoopEffect[] = ['pulse', 'float', 'spin', 'breathe', 'shine']

/** The effects that come from a side or turn about a point, and the sides each can have. */
export const SIDES_OF: Readonly<Partial<Record<MotionEffect, readonly MotionSide[]>>> = {
  slide: [...EDGES, ...CORNERS],
  wipe: MOTION_SIDES,
  grow: MOTION_SIDES,
  zoom: MOTION_SIDES,
  scale: MOTION_SIDES,
  pop: MOTION_SIDES,
  turn: MOTION_SIDES
}

/** Effects whose side is the point they grow or turn about, rather than where they come from. */
export const ABOUT_A_POINT: ReadonlySet<MotionEffect> = new Set<MotionEffect>(['zoom', 'scale', 'pop', 'turn'])

/** The curve each ease draws. Smooth is the older entrances' own (shared/entrance.ts); Swift is a broadcast box move's, quick away and a long soft landing. */
export const EASE_CSS: Readonly<Record<Exclude<MotionEase, 'custom'>, string>> = {
  smooth: 'cubic-bezier(0.33, 1, 0.68, 1)',
  snappy: 'cubic-bezier(0.16, 1, 0.3, 1)',
  gentle: 'cubic-bezier(0.65, 0, 0.35, 1)',
  swift: 'cubic-bezier(0.4, 0, 0.2, 1)',
  bounce: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  linear: 'linear'
}

/** A custom curve's numbers as they start out: Swift's. */
export const DEFAULT_CURVE: [number, number, number, number] = [0.4, 0, 0.2, 1]

/** Milliseconds from one piece to the next when a step does not say. */
export const PIECE_STAGGER: Readonly<Record<Exclude<MotionPieces, 'box'>, number>> = { line: 220, word: 70, letter: 28 }

/** How far a rise or a drop travels when it does not say, in slide units (the slide is 1920 wide), and how blurred a blur starts. */
export const MOTION_TRAVEL = 80
export const MOTION_BLUR = 24
/** The size a zoom, a scale and a pop start at when they do not say. */
export const SIZE_FROM: Readonly<Record<'zoom' | 'scale' | 'pop', number>> = { zoom: 0.85, scale: 0.7, pop: 0.4 }
/** Kept for the browser display's numbers: a zoom's usual start. */
export const MOTION_ZOOM_FROM = SIZE_FROM.zoom
/** The angle a turn starts at when it does not say: a little to the left. */
export const TURN_FROM = -30

/** The longest a step may wait or take: a minute is far past any entrance. */
export const MOTION_MAX_MS = 60_000
/** The most steps an entrance or exit has. */
export const MAX_STEPS = 8

/** How the layers two looks share move between them when the look does not say: the broadcast box move. */
export const LOOK_MOVE: LookMove = { duration: 670, ease: 'swift' }

/** The usual round of each kind of loop. */
export const LOOP_PERIOD: Readonly<Record<MotionLoopEffect, number>> = { pulse: 2000, float: 3000, spin: 8000, breathe: 3000, shine: 3000 }
/** How far a float drifts, in slide units. */
export const FLOAT_TRAVEL = 10

/** How long a cross-fade of new words takes. */
export const WORDS_FADE_MS = 300

/** A new step, as the editor first offers one. */
export const defaultStep = (effect: MotionEffect = 'fade', out = false): MotionStep => ({
  effect,
  ...(SIDES_OF[effect] && !ABOUT_A_POINT.has(effect) ? { side: 'left' as MotionSide } : {}),
  delay: 0,
  duration: out ? 400 : 600,
  ease: 'smooth'
})

/** The side a step comes from, or the point it is about, made sense of for its effect. */
export const sideOf = (step: MotionStep): MotionSide => {
  const sides = SIDES_OF[step.effect]
  if (!sides) return 'left'
  if (step.side && sides.includes(step.side)) return step.side
  if (ABOUT_A_POINT.has(step.effect)) return 'center'
  return step.effect === 'slide' ? 'bottom' : 'left'
}

/** A wipe's tail, in ms behind its edge: nothing for any other step, or a wipe from the middle. */
export const trailOf = (step: MotionStep): number =>
  step.effect === 'wipe' && typeof step.trail === 'number' && step.trail > 0 && sideOf(step) !== 'center' ? Math.min(MOTION_MAX_MS, step.trail) : 0

/** Whether a wipe's edge is soft: only the four straight edges have one. */
const softOf = (step: MotionStep): boolean => step.effect === 'wipe' && step.soft === true && EDGES.includes(sideOf(step))

/** The keyframes a step draws, by name (motionKeyframes holds them all). */
export const keyframesOf = (step: MotionStep): string => {
  const side = sideOf(step)
  switch (step.effect) {
    case 'slide':
      return `mo-${typeof step.distance === 'number' ? 'move' : 'slide'}-${side}`
    case 'wipe':
      return `mo-${softOf(step) ? 'soft' : 'wipe'}-${side}`
    case 'grow':
      return side === 'top' || side === 'bottom' ? 'mo-grow-y' : CORNERS.includes(side) ? 'mo-grow-xy' : 'mo-grow-x'
    default:
      return `mo-${step.effect}`
  }
}

const ORIGIN: Readonly<Record<MotionSide, string>> = {
  left: 'left center',
  right: 'right center',
  top: 'center top',
  bottom: 'center bottom',
  center: 'center',
  'top-left': 'left top',
  'top-right': 'right top',
  'bottom-left': 'left bottom',
  'bottom-right': 'right bottom'
}

/** The point a grow, zoom, scale, pop or turn is about. */
export const originOf = (step: MotionStep): string | undefined =>
  step.effect === 'grow' || ABOUT_A_POINT.has(step.effect) ? ORIGIN[sideOf(step)] : undefined

/** The pieces a step moves a text box's words in: 'box' for anything that is not a text box. */
export const piecesOf = (step: MotionStep, layer: Pick<Layer, 'kind'>): MotionPieces =>
  layer.kind === 'text' && step.pieces && step.pieces !== 'box' ? step.pieces : 'box'

/** Milliseconds from one piece to the next. */
export const staggerOf = (step: MotionStep, pieces: MotionPieces): number =>
  pieces === 'box' ? 0 : Math.max(0, step.stagger ?? PIECE_STAGGER[pieces])

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** A custom curve made safe to draw: x stays within 0–1, y within -2–3. */
export const curveOf = (curve: readonly number[] | undefined): [number, number, number, number] => {
  const c = curve && curve.length === 4 && curve.every((n) => typeof n === 'number' && Number.isFinite(n)) ? curve : DEFAULT_CURVE
  return [clamp(c[0], 0, 1), clamp(c[1], -2, 3), clamp(c[2], 0, 1), clamp(c[3], -2, 3)]
}

/** The CSS timing function of an ease. */
export const easeCss = (ease: MotionEase, curve?: readonly number[]): string =>
  ease === 'custom' ? `cubic-bezier(${curveOf(curve).join(', ')})` : (EASE_CSS[ease] ?? EASE_CSS.smooth)

const msOf = (n: number): number => Math.max(1, Math.round(n))

/**
 * The CSS animation for a step: `out` plays it backwards, holding the layer
 * whole until it starts. `extra` waits that much longer (a piece's place in
 * line, a tail's lag).
 */
export const motionAnimation = (step: MotionStep, out = false, extra = 0): string =>
  `${keyframesOf(step)} ${msOf(step.duration)}ms ${easeCss(step.ease, step.curve)} ${Math.round(Math.max(0, step.delay) + extra)}ms 1 ${out ? 'reverse' : 'normal'} both`

/**
 * A wipe's tail: the same edge, `trail` behind, taking away what the first
 * showed, so the layer runs across and is gone. Backwards (an exit) it comes
 * first, and the run goes back the way it came.
 */
export const tailAnimation = (step: MotionStep, out = false, extra = 0): string =>
  `mo-tail-${sideOf(step)} ${msOf(step.duration)}ms ${easeCss(step.ease, step.curve)} ${Math.round(Math.max(0, step.delay) + extra + (out ? 0 : trailOf(step)))}ms 1 ${out ? 'reverse' : 'normal'} both`

/** The size a zoom, scale or pop starts at. */
export const sizeOf = (step: MotionStep): number =>
  typeof step.size === 'number' && Number.isFinite(step.size)
    ? clamp(step.size, 0, 10)
    : step.effect === 'zoom' || step.effect === 'scale' || step.effect === 'pop'
      ? SIZE_FROM[step.effect]
      : 1

/** The angle a turn starts at. */
export const angleOf = (step: MotionStep): number => (typeof step.angle === 'number' && Number.isFinite(step.angle) ? clamp(step.angle, -1080, 1080) : TURN_FROM)

/** The custom properties a step's keyframes read, for a slide drawn `scale` times its size. */
export const stepVars = (step: MotionStep, scale: number): Record<string, string> => {
  const vars: Record<string, string> = {}
  if (step.effect === 'rise' || step.effect === 'drop') vars['--mo-travel'] = `${(typeof step.distance === 'number' ? step.distance : MOTION_TRAVEL) * scale}px`
  if (step.effect === 'slide' && typeof step.distance === 'number') vars['--mo-dist'] = `${step.distance * scale}px`
  if (step.effect === 'blur') vars['--mo-blur'] = `${Math.max(1, MOTION_BLUR * scale)}px`
  if (step.effect === 'zoom' || step.effect === 'scale' || step.effect === 'pop') vars['--mo-size'] = String(sizeOf(step))
  if (step.effect === 'turn') vars['--mo-angle'] = `${angleOf(step)}deg`
  return vars
}

/* ---------------------------------------------------------------- pieces */

/**
 * A text box's words as pieces and the gaps between them. Pieces move; the
 * gaps — spaces and line ends — stay put, so the words wrap as they would
 * standing still. Letters come grouped in their words, so a word never
 * breaks between two of its letters. Chinese and Japanese have no spaces: a
 * verse of theirs was one word, which came in whole and never wrapped, so it
 * is cut as its lines may break (typesetting.ts).
 */
export type TextPiece = { kind: 'gap'; text: string; at: number } | { kind: 'piece'; text: string; at: number; letters?: Array<{ text: string; at: number }> }

export function splitPieces(text: string, pieces: Exclude<MotionPieces, 'box'>): TextPiece[] {
  const out: TextPiece[] = []
  if (pieces === 'line') {
    let at = 0
    for (const part of text.split(/(\n)/)) {
      if (part === '') continue
      out.push(part === '\n' || part.trim() === '' ? { kind: 'gap', text: part, at } : { kind: 'piece', text: part, at })
      at += part.length
    }
    return out
  }
  let at = 0
  for (const part of text.split(/(\s+)/)) {
    if (part === '') continue
    if (/^\s+$/.test(part)) {
      out.push({ kind: 'gap', text: part, at })
      at += part.length
      continue
    }
    for (const unit of lineUnits(part, pieces === 'letter')) {
      if (pieces === 'word') out.push({ kind: 'piece', text: unit, at })
      else {
        let k = at
        const letters = graphemes(unit).map((g) => {
          const l = { text: g, at: k }
          k += g.length
          return l
        })
        out.push({ kind: 'piece', text: unit, at, letters })
      }
      at += unit.length
    }
  }
  return out
}

/** How many pieces move. */
export const pieceCount = (text: string, pieces: MotionPieces): number => {
  if (pieces === 'box') return 1
  return splitPieces(text, pieces).reduce((n, p) => n + (p.kind === 'piece' ? (p.letters ? p.letters.length : 1) : 0), 0)
}

/** A number from words, the same on every screen, to seed a random order with. */
const hashOf = (text: string): number => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * Each piece's place in line (0 goes first): from the first, from the last,
 * from the middle out (the two either side of it together), or in an order
 * drawn from the words themselves, so every screen draws the same one.
 */
export function pieceRanks(n: number, order: MotionOrder | undefined, seed: string): number[] {
  const idx = Array.from({ length: n }, (_, i) => i)
  switch (order) {
    case 'backward':
      return idx.map((i) => n - 1 - i)
    case 'middle': {
      const mid = (n - 1) / 2
      return idx.map((i) => Math.floor(Math.abs(i - mid)))
    }
    case 'random': {
      let s = hashOf(seed) || 1
      const next = (): number => {
        s = (s + 0x6d2b79f5) >>> 0
        let t = s
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const perm = idx.slice()
      for (let i = perm.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        ;[perm[i], perm[j]] = [perm[j], perm[i]]
      }
      const ranks = new Array<number>(n)
      perm.forEach((piece, k) => (ranks[piece] = k))
      return ranks
    }
    default:
      return idx
  }
}

/** The last place in line of n pieces. */
export const lastRank = (n: number, order: MotionOrder | undefined): number =>
  n <= 1 ? 0 : order === 'middle' ? Math.floor((n - 1) / 2 + 1e-9) : n - 1

/** How long a step runs from its start to the last piece's end (and its tail's), in ms. */
export const stepSpan = (step: MotionStep, layer: Pick<Layer, 'kind'> & Partial<Pick<TextLayer, 'text'>>): number => {
  const pieces = piecesOf(step, layer)
  const n = pieces === 'box' ? 1 : pieceCount(layer.text ?? '', pieces)
  return Math.max(0, step.delay) + Math.max(0, step.duration) + lastRank(n, step.order) * staggerOf(step, pieces) + trailOf(step)
}

/** How long a set of steps runs: its slowest. */
export const stepsSpan = (steps: readonly MotionStep[], layer: Pick<Layer, 'kind'> & Partial<Pick<TextLayer, 'text'>>): number =>
  steps.reduce((most, s) => Math.max(most, stepSpan(s, layer)), 0)

/* ---------------------------------------------------------------- layers */

/** A layer's entrance: its steps, none for one that is simply there. */
export const entrancesOf = (layer: Pick<Layer, 'motion'>): MotionStep[] => layer.motion?.in ?? []

/** A layer's exit: its steps, none for one that simply goes. */
export const exitsOf = (layer: Pick<Layer, 'motion'>): MotionStep[] => layer.motion?.out ?? []

/** How long the slowest of these layers takes to go: how long their slide is kept on screen as it leaves. */
export const exitSpan = (layers: readonly Layer[]): number =>
  layers.reduce((most, l) => (l.visible === false ? most : Math.max(most, stepsSpan(exitsOf(l), l))), 0)

/** How long the slowest of these layers takes to come in. */
export const entranceSpan = (layers: readonly Layer[]): number =>
  layers.reduce((most, l) => (l.visible === false ? most : Math.max(most, stepsSpan(entrancesOf(l), l))), 0)

/** Whether any of these layers has an exit to play. */
export const anyExit = (layers: readonly Layer[]): boolean => layers.some((l) => l.visible !== false && exitsOf(l).length > 0)

/** Whether a layer has any motion of its own: steps in or out, a loop, new words that move, or a build on every slide. */
export const movesByItself = (layer: Pick<Layer, 'motion'>): boolean => {
  const m = layer.motion
  return Boolean(m && ((m.in?.length ?? 0) > 0 || (m.out?.length ?? 0) > 0 || m.loop || (m.change && m.change !== 'cut') || m.again))
}

/** Whether a layer's steps keep it inside its own box. */
export const clipsToBox = (layer: Pick<Layer, 'motion'>): boolean => [...entrancesOf(layer), ...exitsOf(layer)].some((s) => s.clip === true)

/** The steps that move a text box's words in pieces, rather than its box. */
export const pieceSteps = (steps: readonly MotionStep[], layer: Pick<Layer, 'kind'>): MotionStep[] =>
  steps.filter((s) => piecesOf(s, layer) !== 'box')

/** How many boxes a set of steps is drawn in: one a step, and one more for a wipe's tail. */
const boxesFor = (steps: readonly MotionStep[]): number => steps.reduce((n, s) => n + 1 + (trailOf(s) ? 1 : 0), 0)

/**
 * How many nested boxes a layer is drawn in for its steps. The same as it
 * comes and as it goes, so the element under them — a video, a camera — is
 * never made again between its entrance and its exit.
 */
export const motionDepth = (layer: Pick<Layer, 'motion'>): number => Math.max(boxesFor(entrancesOf(layer)), boxesFor(exitsOf(layer)))

/** One of a layer's nested motion boxes: its animation, the point it is about, and the numbers its keyframes read. */
export interface MotionBox {
  animation?: string
  origin?: string
  vars?: Record<string, string>
}

/**
 * The boxes' animations as these steps play, coming in or (`out`) going,
 * `count` of them: the spare ones stand still. A text box whose words move in
 * pieces is there from the first piece's start, and gone at the last's end.
 */
export function motionBoxes(
  steps: readonly MotionStep[],
  layer: Pick<Layer, 'kind'> & Partial<Pick<TextLayer, 'text'>>,
  out: boolean,
  scale: number,
  count: number
): MotionBox[] {
  const boxes: MotionBox[] = []
  const pieced = pieceSteps(steps, layer)
  const anyBox = steps.some((s) => piecesOf(s, layer) === 'box')
  let shown = false
  for (const step of steps) {
    if (piecesOf(step, layer) !== 'box') {
      if (!anyBox && !shown) {
        shown = true
        const first = Math.min(...pieced.map((s) => Math.max(0, s.delay)))
        const last = Math.max(...pieced.map((s) => stepSpan(s, layer)))
        boxes.push({ animation: out ? `mo-show 1ms linear ${Math.round(last)}ms 1 reverse both` : `mo-show 1ms linear ${Math.round(first)}ms 1 normal both` })
      } else boxes.push({})
      continue
    }
    const trail = trailOf(step)
    boxes.push({ animation: motionAnimation(step, out, out ? trail : 0), origin: originOf(step), vars: stepVars(step, scale) })
    if (trail) boxes.push({ animation: tailAnimation(step, out) })
  }
  while (boxes.length < count) boxes.push({})
  return boxes
}

/** A loop's round, made sense of. */
export const periodOf = (loop: MotionLoop): number => Math.min(MOTION_MAX_MS, Math.max(200, Math.round(loop.period || LOOP_PERIOD[loop.effect])))

/** The CSS animation of a loop, starting once the entrance is over. */
export const loopAnimation = (loop: MotionLoop, after: number): string =>
  `mo-loop-${loop.effect} ${periodOf(loop)}ms ${loop.effect === 'spin' || loop.effect === 'shine' ? 'linear' : 'ease-in-out'} ${Math.round(Math.max(0, after))}ms infinite both`

/** The light a shine sweeps across a layer with: a bright copy of it, seen through a moving band. */
export const SHINE_MASK = 'linear-gradient(100deg, transparent 42%, #000 50%, transparent 58%)'

/** Layers a shine copies; a video, a camera or a web page is not drawn twice. */
export const shines = (layer: Pick<Layer, 'kind'>): boolean => layer.kind !== 'video' && layer.kind !== 'videoInput' && layer.kind !== 'html'

/** How a look moves to this one, made sense of. */
export const lookMoveOf = (move: LookMove | null | undefined): LookMove => (move ? { ...LOOK_MOVE, ...move } : LOOK_MOVE)

/* ------------------------------------------------------------- keyframes */

/** The pop of a timer's digits as a second comes, as a CSS animation. */
export const TICK_ANIMATION = 'mo-tick 420ms cubic-bezier(.16,1,.3,1) both'

/**
 * Every keyframe a step can draw. The screens and the browser display put
 * this one text in a style sheet, so the two cannot drift apart.
 */
export const motionKeyframes = (): string => {
  const k = (name: string, from: string, to = ''): string => `@keyframes ${name}{from{${from}}to{${to}}}`
  const hidden = 'opacity:0;'
  const dist = 'var(--mo-dist,120px)'
  const slides: Array<[MotionSide, string, string]> = [
    ['left', 'translateX(-100%)', `translateX(calc(-1 * ${dist}))`],
    ['right', 'translateX(100%)', `translateX(${dist})`],
    ['top', 'translateY(-100%)', `translateY(calc(-1 * ${dist}))`],
    ['bottom', 'translateY(100%)', `translateY(${dist})`],
    ['top-left', 'translate(-100%,-100%)', `translate(calc(-1 * ${dist}),calc(-1 * ${dist}))`],
    ['top-right', 'translate(100%,-100%)', `translate(${dist},calc(-1 * ${dist}))`],
    ['bottom-left', 'translate(-100%,100%)', `translate(calc(-1 * ${dist}),${dist})`],
    ['bottom-right', 'translate(100%,100%)', `translate(${dist},${dist})`]
  ]
  // What a wipe from each side has not yet shown, and what its tail has taken away at its end.
  const wipes: Array<[MotionSide, string, string]> = [
    ['left', 'inset(0 100% 0 0)', 'inset(0 0 0 100%)'],
    ['right', 'inset(0 0 0 100%)', 'inset(0 100% 0 0)'],
    ['top', 'inset(0 0 100% 0)', 'inset(100% 0 0 0)'],
    ['bottom', 'inset(100% 0 0 0)', 'inset(0 0 100% 0)'],
    ['center', 'inset(0 50% 0 50%)', 'inset(0 50% 0 50%)'],
    ['top-left', 'inset(0 100% 100% 0)', 'inset(100% 0 0 100%)'],
    ['top-right', 'inset(0 0 100% 100%)', 'inset(100% 100% 0 0)'],
    ['bottom-left', 'inset(100% 100% 0 0)', 'inset(0 0 100% 100%)'],
    ['bottom-right', 'inset(100% 0 0 100%)', 'inset(0 100% 100% 0)']
  ]
  /*
   * A soft edge is a mask whose fade travels across the box: 225% of it wide,
   * so it starts with the box wholly past the fade and ends wholly before it.
   */
  const soft: Array<[MotionSide, string, string, string, string]> = [
    ['left', 'to right', '225% 100%', '100% 0', '0% 0'],
    ['right', 'to left', '225% 100%', '0% 0', '100% 0'],
    ['top', 'to bottom', '100% 225%', '0 100%', '0 0%'],
    ['bottom', 'to top', '100% 225%', '0 0%', '0 100%']
  ]
  const mask = (dir: string, size: string, at: string): string =>
    `-webkit-mask-image:linear-gradient(${dir},#000 44.44%,transparent 55.56%);mask-image:linear-gradient(${dir},#000 44.44%,transparent 55.56%);-webkit-mask-size:${size};mask-size:${size};-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:${at};mask-position:${at}`
  return [
    k('mo-fade', hidden),
    k('mo-rise', `${hidden}transform:translateY(var(--mo-travel,40px))`),
    k('mo-drop', `${hidden}transform:translateY(calc(-1 * var(--mo-travel,40px)))`),
    ...slides.map(([side, own]) => k(`mo-slide-${side}`, `transform:${own}`)),
    ...slides.map(([side, , far]) => k(`mo-move-${side}`, `transform:${far}`)),
    ...wipes.map(([side, from]) => k(`mo-wipe-${side}`, `clip-path:${from}`, 'clip-path:inset(0 0 0 0)')),
    ...wipes.filter(([side]) => side !== 'center').map(([side, , gone]) => k(`mo-tail-${side}`, 'clip-path:inset(0 0 0 0)', `clip-path:${gone}`)),
    ...soft.map(([side, dir, size, from, to]) => k(`mo-soft-${side}`, mask(dir, size, from), mask(dir, size, to))),
    k('mo-grow-x', 'transform:scaleX(0)'),
    k('mo-grow-y', 'transform:scaleY(0)'),
    k('mo-grow-xy', 'transform:scale(0)'),
    k('mo-zoom', `${hidden}transform:scale(var(--mo-size,.85))`),
    k('mo-scale', 'transform:scale(var(--mo-size,.7))'),
    '@keyframes mo-pop{0%{opacity:0;transform:scale(var(--mo-size,.4))}55%{opacity:1;transform:scale(1.06)}100%{opacity:1;transform:none}}',
    k('mo-turn', 'transform:rotate(var(--mo-angle,-30deg))'),
    k('mo-blur', `${hidden}filter:blur(var(--mo-blur,12px))`),
    '@keyframes mo-flicker{0%{opacity:0}12%{opacity:1}22%{opacity:0}36%{opacity:.55}48%{opacity:.08}62%{opacity:1}74%{opacity:.35}86%,100%{opacity:1}}',
    // A box whose words move in pieces is there from its step's start, and gone at its end.
    '@keyframes mo-show{from{visibility:hidden}to{visibility:visible}}',
    // While it is up.
    // A timer's digits as a second comes (TimerLayer.pulse).
    '@keyframes mo-tick{from{opacity:.65;transform:scale(1.14)}to{opacity:1;transform:none}}',
    '@keyframes mo-loop-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.045)}}',
    '@keyframes mo-loop-float{0%,100%{transform:translateY(0)}50%{transform:translateY(calc(-1 * var(--mo-float,8px)))}}',
    '@keyframes mo-loop-spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
    '@keyframes mo-loop-breathe{0%,100%{opacity:1}50%{opacity:.55}}',
    '@keyframes mo-loop-shine{0%{-webkit-mask-position:110% 0;mask-position:110% 0}55%,100%{-webkit-mask-position:-10% 0;mask-position:-10% 0}}',
    // New words cross-fading with the old.
    k('mo-words-in', hidden),
    // A prop or a message as a whole, coming up and going (overlay-transition.ts).
    '@keyframes ov-fade-in{from{opacity:0}to{opacity:1}}',
    '@keyframes ov-fade-out{from{opacity:1}to{opacity:0}}',
    '@keyframes ov-slide-in{from{transform:var(--ov-away)}}',
    '@keyframes ov-slide-out{to{transform:var(--ov-away)}}',
    '@keyframes ov-wipe-in{0%{clip-path:var(--ov-none)}99%{clip-path:var(--ov-whole)}100%{clip-path:inset(0 0 0 0)}}',
    '@keyframes ov-wipe-out{0%{clip-path:inset(0 0 0 0)}1%{clip-path:var(--ov-whole)}100%{clip-path:var(--ov-none)}}',
    '@keyframes ov-zoom-in{from{opacity:0;transform:scale(.8)}}',
    '@keyframes ov-zoom-out{to{opacity:0;transform:scale(.8)}}',
    '@keyframes ov-blur-in{from{opacity:0;filter:blur(var(--ov-blur,24px))}}',
    '@keyframes ov-blur-out{to{opacity:0;filter:blur(var(--ov-blur,24px))}}',
    // Words being fitted are measured at rest (renderer lib/fit.ts): important outranks an animation without restarting it.
    '[data-fitting] [data-motion-piece],[data-fitting] [data-timer-pulse]{transform:none!important}'
  ].join('\n')
}

/* ---------------------------------------------------------------- reading */

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined

const ms = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(MOTION_MAX_MS, Math.max(0, Math.round(v))) : fallback

const num = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined)

/** A step read from anywhere — a file, the LAN API, the assistant — or null when it is not one. */
export const coerceStep = (raw: unknown): MotionStep | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const effect = pick(MOTION_EFFECTS, r.effect)
  if (!effect) return null
  const side = pick(MOTION_SIDES, r.side)
  const pieces = pick(MOTION_PIECES, r.pieces)
  const step: MotionStep = {
    effect,
    delay: ms(r.delay, 0),
    duration: Math.max(1, ms(r.duration, 600)),
    ease: pick(MOTION_EASES, r.ease) ?? 'smooth'
  }
  if (step.ease === 'custom') {
    if (Array.isArray(r.curve) && r.curve.length === 4 && r.curve.every((n) => typeof n === 'number' && Number.isFinite(n))) step.curve = curveOf(r.curve as number[])
    else step.ease = 'swift'
  }
  if (side && SIDES_OF[effect]?.includes(side)) step.side = side
  if (pieces && pieces !== 'box') {
    step.pieces = pieces
    const order = pick(MOTION_ORDERS, r.order)
    if (order && order !== 'forward') step.order = order
    if (r.stagger !== undefined) step.stagger = Math.min(5000, ms(r.stagger, PIECE_STAGGER[pieces]))
  }
  if (effect === 'slide' || effect === 'rise' || effect === 'drop') {
    const d = num(r.distance, 0, 20_000)
    if (d !== undefined) step.distance = Math.round(d)
  }
  if (effect === 'zoom' || effect === 'scale' || effect === 'pop') {
    const sz = num(r.size, 0, 10)
    if (sz !== undefined) step.size = Math.round(sz * 1000) / 1000
  }
  if (effect === 'turn') {
    const a = num(r.angle, -1080, 1080)
    if (a !== undefined) step.angle = Math.round(a * 10) / 10
  }
  if (effect === 'wipe') {
    if (r.soft === true) step.soft = true
    const t = num(r.trail, 0, MOTION_MAX_MS)
    if (t) step.trail = Math.round(t)
  }
  if (r.clip === true) step.clip = true
  return step
}

/** An entrance or exit read from anywhere: a list of steps, or one step alone as the first files had it. */
export const coerceSteps = (raw: unknown): MotionStep[] => {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : []
  return list
    .map(coerceStep)
    .filter((s): s is MotionStep => s !== null)
    .slice(0, MAX_STEPS)
}

/** A loop read from anywhere, or undefined. */
export const coerceLoop = (raw: unknown): MotionLoop | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined
  const r = raw as Record<string, unknown>
  const effect = pick(MOTION_LOOPS, r.effect)
  if (!effect) return undefined
  return { effect, period: Math.min(MOTION_MAX_MS, Math.max(200, ms(r.period, LOOP_PERIOD[effect]))) }
}

/** A layer's motion read from anywhere, or undefined when it has none worth keeping. */
export const coerceMotion = (raw: unknown): LayerMotion | undefined => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const inSteps = coerceSteps(r.in)
  const outSteps = coerceSteps(r.out)
  const change = pick(MOTION_CHANGES, r.change)
  const loop = coerceLoop(r.loop)
  const motion: LayerMotion = {}
  if (inSteps.length) motion.in = inSteps
  if (outSteps.length) motion.out = outSteps
  if (change && change !== 'cut') motion.change = change
  if (r.again === true) motion.again = true
  if (loop) motion.loop = loop
  return Object.keys(motion).length ? motion : undefined
}

/** How a look moves to the next, read from anywhere, or null for the usual. */
export const coerceLookMove = (raw: unknown): LookMove | null => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const ease = pick(MOTION_EASES, r.ease) ?? LOOK_MOVE.ease
  const move: LookMove = { duration: Math.max(0, ms(r.duration, LOOK_MOVE.duration)), ease }
  if (ease === 'custom') {
    if (Array.isArray(r.curve) && r.curve.length === 4) move.curve = curveOf(r.curve as number[])
    else move.ease = LOOK_MOVE.ease
  }
  return move
}
