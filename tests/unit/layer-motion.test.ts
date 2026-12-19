/**
 * A layer's entrance and exit (src/shared/motion.ts), the QR layer's code
 * (src/shared/qr.ts), the parallelogram and gradient shapes
 * (src/shared/shape-geometry.ts), and what carries on between slides when
 * layers move by themselves (handover.ts).
 */
import { describe, expect, it } from 'vitest'
import {
  anyExit,
  coerceLookMove,
  coerceMotion,
  coerceStep,
  coerceSteps,
  curveOf,
  defaultStep,
  easeCss,
  entranceSpan,
  exitSpan,
  keyframesOf,
  lastRank,
  lookMoveOf,
  loopAnimation,
  motionAnimation,
  motionBoxes,
  motionDepth,
  motionKeyframes,
  movesByItself,
  originOf,
  pieceCount,
  pieceRanks,
  sideOf,
  splitPieces,
  stepSpan,
  stepVars,
  tailAnimation
} from '../../src/shared/motion'
import { qrDrawing, qrSvg } from '../../src/shared/qr'
import { isGradientFill, isPolygonShape, polygonClip, polygonPoints } from '../../src/shared/shape-geometry'
import { planHandover } from '../../src/renderer/src/components/slide/handover'
import { coerceLayer } from '../../src/main/services/formats'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Layer, MotionStep, Slide } from '../../src/shared/types'

const step = (over: Partial<MotionStep> = {}): MotionStep => ({ effect: 'fade', delay: 0, duration: 500, ease: 'smooth', ...over })

const text = (id: string, words: string, extra: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: 'Text',
    rect: { x: 160, y: 700, w: 1600, h: 200 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: words,
    style: defaultTextStyle({ fontSize: 72 }),
    highlights: [],
    linkedKey: null,
    ...extra
  }) as Layer

const bar = (id: string, extra: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'shape',
    name: 'Bar',
    rect: { x: 0, y: 900, w: 1920, h: 180 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#123456',
    stroke: null,
    radius: 0,
    ...extra
  }) as Layer

const slide = (id: string, layers: Layer[]): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 400 },
  layers
})

describe('motion steps', () => {
  it('names the keyframes each effect and side draws', () => {
    expect(keyframesOf(step({ effect: 'wipe', side: 'right' }))).toBe('mo-wipe-right')
    expect(keyframesOf(step({ effect: 'wipe', side: 'top-left' }))).toBe('mo-wipe-top-left')
    expect(keyframesOf(step({ effect: 'wipe', side: 'left', soft: true }))).toBe('mo-soft-left')
    // Only a straight edge is soft.
    expect(keyframesOf(step({ effect: 'wipe', side: 'center', soft: true }))).toBe('mo-wipe-center')
    expect(keyframesOf(step({ effect: 'slide', side: 'top' }))).toBe('mo-slide-top')
    expect(keyframesOf(step({ effect: 'slide', side: 'bottom-right' }))).toBe('mo-slide-bottom-right')
    // A slide that says how far comes that far, not from off its own size.
    expect(keyframesOf(step({ effect: 'slide', side: 'left', distance: 300 }))).toBe('mo-move-left')
    expect(keyframesOf(step({ effect: 'grow', side: 'bottom' }))).toBe('mo-grow-y')
    expect(keyframesOf(step({ effect: 'grow', side: 'center' }))).toBe('mo-grow-x')
    expect(keyframesOf(step({ effect: 'grow', side: 'bottom-left' }))).toBe('mo-grow-xy')
    expect(keyframesOf(step({ effect: 'pop' }))).toBe('mo-pop')
    // Every name drawn is in the one style sheet the screens and the browser display share.
    const sheet = motionKeyframes()
    for (const effect of ['fade', 'rise', 'drop', 'zoom', 'scale', 'pop', 'turn', 'blur', 'flicker'] as const) expect(sheet).toContain(`@keyframes mo-${effect}{`)
    for (const side of ['left', 'right', 'top', 'bottom', 'center', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const)
      expect(sheet).toContain(`@keyframes mo-wipe-${side}{`)
    for (const side of ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      expect(sheet).toContain(`@keyframes mo-slide-${side}{`)
      expect(sheet).toContain(`@keyframes mo-move-${side}{`)
      expect(sheet).toContain(`@keyframes mo-tail-${side}{`)
    }
    for (const side of ['left', 'right', 'top', 'bottom'] as const) expect(sheet).toContain(`@keyframes mo-soft-${side}{`)
    for (const loop of ['pulse', 'float', 'spin', 'breathe', 'shine'] as const) expect(sheet).toContain(`@keyframes mo-loop-${loop}{`)
    for (const name of ['mo-grow-x', 'mo-grow-y', 'mo-grow-xy', 'mo-show', 'mo-words-in']) expect(sheet).toContain(`@keyframes ${name}{`)
  })

  it('makes sense of a side the effect cannot come from', () => {
    expect(sideOf(step({ effect: 'slide', side: 'center' }))).toBe('bottom')
    expect(sideOf(step({ effect: 'wipe' }))).toBe('left')
    expect(sideOf(step({ effect: 'zoom' }))).toBe('center')
    expect(originOf(step({ effect: 'grow', side: 'right' }))).toBe('right center')
    expect(originOf(step({ effect: 'scale', side: 'bottom-left' }))).toBe('left bottom')
    expect(originOf(step({ effect: 'turn' }))).toBe('center')
    expect(originOf(step({ effect: 'fade' }))).toBeUndefined()
    expect(originOf(step({ effect: 'wipe', side: 'right' }))).toBeUndefined()
  })

  it('plays an exit as its entrance backwards, held whole until it starts', () => {
    const s = step({ effect: 'wipe', side: 'left', delay: 200, duration: 700, ease: 'snappy' })
    expect(motionAnimation(s)).toBe('mo-wipe-left 700ms cubic-bezier(0.16, 1, 0.3, 1) 200ms 1 normal both')
    expect(motionAnimation(s, true, 140)).toBe('mo-wipe-left 700ms cubic-bezier(0.16, 1, 0.3, 1) 340ms 1 reverse both')
  })

  it('draws a curve of its own, kept to one that can be drawn', () => {
    expect(easeCss('custom', [0, 0.4, 0.3, 1])).toBe('cubic-bezier(0, 0.4, 0.3, 1)')
    expect(easeCss('swift')).toBe('cubic-bezier(0.4, 0, 0.2, 1)')
    // x outside 0–1 cannot be drawn; a curve that is not four numbers is Swift's.
    expect(curveOf([-1, 5, 2, -9])).toEqual([0, 3, 1, -2])
    expect(curveOf([1, 2])).toEqual([0.4, 0, 0.2, 1])
    expect(motionAnimation(step({ ease: 'custom', curve: [0.9, 0.1, 0, 1] }))).toContain('cubic-bezier(0.9, 0.1, 0, 1)')
  })

  it('gives each step its own distance, size and angle, in screen units', () => {
    expect(stepVars(step({ effect: 'rise' }), 0.5)).toEqual({ '--mo-travel': '40px' })
    expect(stepVars(step({ effect: 'rise', distance: 300 }), 0.5)).toEqual({ '--mo-travel': '150px' })
    expect(stepVars(step({ effect: 'slide', side: 'left', distance: 300 }), 0.5)).toEqual({ '--mo-dist': '150px' })
    expect(stepVars(step({ effect: 'slide', side: 'left' }), 0.5)).toEqual({})
    expect(stepVars(step({ effect: 'scale' }), 1)).toEqual({ '--mo-size': '0.7' })
    expect(stepVars(step({ effect: 'pop', size: 0.2 }), 1)).toEqual({ '--mo-size': '0.2' })
    expect(stepVars(step({ effect: 'turn', angle: 90 }), 1)).toEqual({ '--mo-angle': '90deg' })
  })

  it('runs a wipe’s tail behind its edge, and first as it goes back', () => {
    const s = step({ effect: 'wipe', side: 'left', duration: 500, trail: 200 })
    expect(tailAnimation(s)).toBe('mo-tail-left 500ms cubic-bezier(0.33, 1, 0.68, 1) 200ms 1 normal both')
    expect(tailAnimation(s, true)).toBe('mo-tail-left 500ms cubic-bezier(0.33, 1, 0.68, 1) 0ms 1 reverse both')
    expect(stepSpan(s, bar('b'))).toBe(700)
    // A wipe from the middle has no edge to run behind.
    expect(stepSpan(step({ effect: 'wipe', side: 'center', duration: 500, trail: 200 }), bar('b'))).toBe(500)
  })

  it('splits words into pieces and keeps the gaps where they are', () => {
    const words = splitPieces('Seek first\nthe kingdom', 'word')
    expect(words.filter((p) => p.kind === 'piece').map((p) => p.text)).toEqual(['Seek', 'first', 'the', 'kingdom'])
    expect(words.map((p) => p.text).join('')).toBe('Seek first\nthe kingdom')
    const lines = splitPieces('Seek first\nthe kingdom', 'line')
    expect(lines.filter((p) => p.kind === 'piece').map((p) => p.text)).toEqual(['Seek first', 'the kingdom'])
    const letters = splitPieces('Go on', 'letter')
    expect(letters.filter((p) => p.kind === 'piece').map((p) => p.letters?.map((l) => l.text).join('|'))).toEqual(['G|o', 'o|n'])
    // Each letter knows where it is in the words, for highlights.
    expect(letters[2]).toMatchObject({ kind: 'piece', at: 3, letters: [{ text: 'o', at: 3 }, { text: 'n', at: 4 }] })
    expect(pieceCount('Seek first the kingdom', 'word')).toBe(4)
    expect(pieceCount('Go on', 'letter')).toBe(4)
    expect(pieceCount('anything', 'box')).toBe(1)
  })

  it('puts pieces in line from the first, the last, the middle or at random, the same on every screen', () => {
    expect(pieceRanks(4, undefined, 'x')).toEqual([0, 1, 2, 3])
    expect(pieceRanks(4, 'backward', 'x')).toEqual([3, 2, 1, 0])
    // The two either side of the middle go together.
    expect(pieceRanks(5, 'middle', 'x')).toEqual([2, 1, 0, 1, 2])
    expect(pieceRanks(4, 'middle', 'x')).toEqual([1, 0, 0, 1])
    expect(lastRank(5, 'middle')).toBe(2)
    expect(lastRank(4, 'middle')).toBe(1)
    const random = pieceRanks(12, 'random', 'Seek first the kingdom')
    expect([...random].sort((a, b) => a - b)).toEqual(Array.from({ length: 12 }, (_, i) => i))
    expect(pieceRanks(12, 'random', 'Seek first the kingdom')).toEqual(random)
    expect(random).not.toEqual(pieceRanks(12, undefined, ''))
  })

  it('times a step to its last piece', () => {
    const words = text('t', 'one two three')
    expect(stepSpan(step({ delay: 100, duration: 400, pieces: 'word', stagger: 50 }), words)).toBe(100 + 400 + 2 * 50)
    // From the middle, the last goes out with the second.
    expect(stepSpan(step({ delay: 100, duration: 400, pieces: 'word', stagger: 50, order: 'middle' }), words)).toBe(100 + 400 + 50)
    // A box that is not text moves whole, whatever the step says.
    expect(stepSpan(step({ delay: 100, duration: 400, pieces: 'word', stagger: 50 }), bar('b'))).toBe(500)
  })

  it('keeps a leaving slide as long as its slowest exit, of all its steps', () => {
    const layers = [
      bar('a', { motion: { out: [step({ duration: 300 })] } }),
      bar('b', { motion: { out: [step({ duration: 100 }), step({ delay: 200, duration: 500 })] } }),
      bar('c', { motion: { in: [step({ duration: 9000 })] } }),
      bar('d', { visible: false, motion: { out: [step({ duration: 9000 })] } })
    ]
    expect(exitSpan(layers)).toBe(700)
    expect(entranceSpan(layers)).toBe(9000)
    expect(anyExit(layers)).toBe(true)
    expect(anyExit([bar('x', { motion: { in: [step()] } })])).toBe(false)
  })

  it('draws each step in a box of its own, the same number coming and going', () => {
    const panel = bar('p', {
      motion: {
        in: [step({ effect: 'wipe', side: 'left', duration: 500, trail: 200 }), step({ effect: 'scale', side: 'bottom-left', duration: 400 })],
        out: [step({ effect: 'fade', duration: 300 })]
      }
    })
    // The wipe, its tail, the scale.
    expect(motionDepth(panel)).toBe(3)
    const inBoxes = motionBoxes(panel.motion!.in!, panel, false, 0.5, 3)
    expect(inBoxes.map((b) => b.animation?.split(' ')[0])).toEqual(['mo-wipe-left', 'mo-tail-left', 'mo-scale'])
    expect(inBoxes[2]).toMatchObject({ origin: 'left bottom', vars: { '--mo-size': '0.7' } })
    // Going, the spare boxes stand still, so what is under them is never made again.
    const outBoxes = motionBoxes(panel.motion!.out!, panel, true, 0.5, 3)
    expect(outBoxes).toHaveLength(3)
    expect(outBoxes[0].animation).toBe('mo-fade 300ms cubic-bezier(0.33, 1, 0.68, 1) 0ms 1 reverse both')
    expect(outBoxes[1]).toEqual({})
    // A wipe with a tail goes back the way it came: the tail first, then the edge.
    const back = motionBoxes([step({ effect: 'wipe', side: 'left', duration: 500, trail: 200 })], panel, true, 1, 2)
    expect(back[0].animation).toContain(' 200ms 1 reverse')
    expect(back[1].animation).toContain(' 0ms 1 reverse')
  })

  it('shows a box whose words come in pieces from its first piece to its last', () => {
    const words = text('t', 'one two three', { motion: { in: [step({ effect: 'rise', pieces: 'word', delay: 100, stagger: 50 })] } })
    expect(motionBoxes(words.motion!.in!, words, false, 1, 1)).toEqual([{ animation: 'mo-show 1ms linear 100ms 1 normal both' }])
    expect(motionBoxes(words.motion!.in!, words, true, 1, 1)).toEqual([{ animation: 'mo-show 1ms linear 700ms 1 reverse both' }])
    // With a step that moves the box too, the box is there from the start.
    const both = [step({ effect: 'wipe' }), step({ effect: 'rise', pieces: 'word' })]
    expect(motionBoxes(both, words, false, 1, 2)[1]).toEqual({})
  })

  it('loops once its entrance is over', () => {
    expect(loopAnimation({ effect: 'pulse', period: 2000 }, 640)).toBe('mo-loop-pulse 2000ms ease-in-out 640ms infinite both')
    expect(loopAnimation({ effect: 'shine', period: 10 }, 0)).toBe('mo-loop-shine 200ms linear 0ms infinite both')
  })

  it('knows a layer that moves by itself', () => {
    expect(movesByItself(bar('a'))).toBe(false)
    expect(movesByItself(bar('a', { motion: { loop: { effect: 'spin', period: 8000 } } }))).toBe(true)
    expect(movesByItself(bar('a', { motion: { change: 'fade' } }))).toBe(true)
    expect(movesByItself(bar('a', { motion: { again: true } }))).toBe(true)
    expect(movesByItself(bar('a', { motion: { in: [] } }))).toBe(false)
  })

  it('reads steps from files and the LAN API, dropping what cannot be one', () => {
    expect(coerceStep({ effect: 'zap' })).toBeNull()
    expect(coerceStep(null)).toBeNull()
    expect(coerceStep({ effect: 'wipe', side: 'center', delay: -5, duration: 1e9, ease: 'odd', pieces: 'box' })).toEqual({
      effect: 'wipe',
      side: 'center',
      delay: 0,
      duration: 60_000,
      ease: 'smooth'
    })
    // A side the effect cannot use is not kept; a stagger and an order only with pieces.
    expect(coerceStep({ effect: 'fade', side: 'left', stagger: 40, order: 'random' })).toEqual({ effect: 'fade', delay: 0, duration: 600, ease: 'smooth' })
    expect(coerceStep({ effect: 'rise', pieces: 'word', stagger: 40, order: 'middle' })).toMatchObject({ pieces: 'word', stagger: 40, order: 'middle' })
    // Each number only where its effect reads it.
    expect(coerceStep({ effect: 'slide', side: 'top-left', distance: 240.4, size: 2, trail: 90 })).toEqual({
      effect: 'slide',
      side: 'top-left',
      delay: 0,
      duration: 600,
      ease: 'smooth',
      distance: 240
    })
    expect(coerceStep({ effect: 'wipe', soft: true, trail: 200, clip: true })).toMatchObject({ soft: true, trail: 200, clip: true })
    expect(coerceStep({ effect: 'turn', angle: 5000 })).toMatchObject({ angle: 1080 })
    expect(coerceStep({ effect: 'pop', size: 0.25 })).toMatchObject({ size: 0.25 })
    // A curve of its own needs its four numbers, or it is Swift.
    expect(coerceStep({ effect: 'fade', ease: 'custom', curve: [0, 0.4, 0.3, 1] })).toMatchObject({ ease: 'custom', curve: [0, 0.4, 0.3, 1] })
    expect(coerceStep({ effect: 'fade', ease: 'custom' })).toMatchObject({ ease: 'swift' })
    expect(coerceStep({ effect: 'fade', ease: 'custom' })).not.toHaveProperty('curve')
    expect(defaultStep('wipe')).toMatchObject({ effect: 'wipe', side: 'left' })
    expect(defaultStep('zoom')).not.toHaveProperty('side')
  })

  it('reads an entrance as a list of steps, or one step alone as the first files had it', () => {
    expect(coerceSteps({ effect: 'fade' })).toEqual([{ effect: 'fade', delay: 0, duration: 600, ease: 'smooth' }])
    expect(coerceSteps([{ effect: 'fade' }, { effect: 'zap' }, { effect: 'rise' }]).map((s) => s.effect)).toEqual(['fade', 'rise'])
    expect(coerceSteps(Array.from({ length: 20 }, () => ({ effect: 'fade' })))).toHaveLength(8)
    expect(coerceSteps(undefined)).toEqual([])
    expect(coerceMotion({ in: { effect: 'nope' } })).toBeUndefined()
    expect(coerceMotion({ out: { effect: 'slide', side: 'right' } })).toEqual({
      out: [{ effect: 'slide', side: 'right', delay: 0, duration: 600, ease: 'smooth' }]
    })
    expect(coerceMotion({ change: 'again', again: true, loop: { effect: 'float', period: 50 } })).toEqual({
      change: 'again',
      again: true,
      loop: { effect: 'float', period: 200 }
    })
    // Cut is how new words come anyway; a loop must be one.
    expect(coerceMotion({ change: 'cut', loop: { effect: 'wobble' } })).toBeUndefined()
  })

  it('reads how a look moves to the next, and the usual when it does not say', () => {
    expect(coerceLookMove(undefined)).toBeNull()
    expect(coerceLookMove({ duration: 880, ease: 'custom', curve: [0, 0.4, 0.3, 1] })).toEqual({ duration: 880, ease: 'custom', curve: [0, 0.4, 0.3, 1] })
    expect(coerceLookMove({ ease: 'custom' })).toEqual({ duration: 670, ease: 'swift' })
    expect(coerceLookMove({ duration: -4, ease: 'gentle' })).toEqual({ duration: 0, ease: 'gentle' })
    expect(lookMoveOf(null)).toEqual({ duration: 670, ease: 'swift' })
    expect(lookMoveOf({ duration: 400, ease: 'linear' })).toEqual({ duration: 400, ease: 'linear' })
  })

  it('keeps motion, shadow, frame and QR fields through a file', () => {
    const read = coerceLayer({
      ...bar('b'),
      motion: { in: { effect: 'grow', side: 'left', delay: 0, duration: 300, ease: 'snappy' } },
      shadow: { x: 0, y: 8, blur: 24, color: 'rgba(0,0,0,.5)' }
    })
    expect(read).toMatchObject({ motion: { in: [{ effect: 'grow', side: 'left' }] }, shadow: { y: 8, blur: 24 } })
    const cam = coerceLayer({ kind: 'videoInput', inputId: 'cam', fit: 'cover', radius: 12, stroke: { width: 6, color: '#fff' }, crop: { scale: 1.6, x: 10, y: -5 } })
    expect(cam).toMatchObject({ kind: 'videoInput', stroke: { width: 6, color: '#fff' }, crop: { scale: 1.6, x: 10, y: -5 } })
    const qr = coerceLayer({ kind: 'qr', text: 'https://example.org/give', color: '#111', background: null, margin: 99 })
    expect(qr).toMatchObject({ kind: 'qr', text: 'https://example.org/give', color: '#111', background: null, margin: 8 })
    expect(coerceLayer({ kind: 'shape', shape: 'parallelogram' })).toMatchObject({ shape: 'parallelogram' })
    // A layer with nothing to keep keeps nothing new.
    const plain = coerceLayer(bar('p'))!
    expect('motion' in plain).toBe(false)
    expect('shadow' in plain).toBe(false)
  })
})

describe('QR codes', () => {
  it('draws a code a phone can read: square, with finder patterns in three corners', () => {
    const qr = qrDrawing('https://example.org/give', 0)!
    expect(qr.size).toBeGreaterThanOrEqual(21)
    expect((qr.size - 21) % 4).toBe(0)
    // The top-left finder's outer ring starts the first row.
    expect(qr.path.startsWith('M0 0h7v1h-7z')).toBe(true)
    // A margin moves everything in by that many squares.
    const framed = qrDrawing('https://example.org/give', 2)!
    expect(framed.size).toBe(qr.size + 4)
    expect(framed.path.startsWith('M2 2h7v1h-7z')).toBe(true)
  })

  it('has nothing to draw for empty text, and an SVG for exports', () => {
    expect(qrDrawing('   ')).toBeNull()
    expect(qrSvg('', '#000', null)).toBe('')
    const svg = qrSvg('hello', '#112233', '#ffffff', 1)
    expect(svg).toContain('<svg')
    expect(svg).toContain('fill="#112233"')
    expect(svg).toContain('fill="#ffffff"')
  })
})

describe('shapes', () => {
  it('leans a parallelogram by its height, not its width', () => {
    expect(isPolygonShape('parallelogram')).toBe(true)
    expect(polygonPoints('parallelogram', 1000, 100)).toBe('45,0 1000,0 955,100 0,100')
    expect(polygonPoints('parallelogram', 400, 100)).toBe('45,0 400,0 355,100 0,100')
    expect(polygonClip('parallelogram', 1000, 100)).toBe('polygon(4.5% 0%, 100% 0%, 95.5% 100%, 0% 100%)')
    expect(polygonClip('triangle', 200, 100)).toBe('polygon(50% 0%, 100% 100%, 0% 100%)')
  })

  it('tells a gradient fill from a colour', () => {
    expect(isGradientFill('linear-gradient(90deg, #f00, #00f)')).toBe(true)
    expect(isGradientFill(' radial-gradient(#fff, #000)')).toBe(true)
    expect(isGradientFill('#ff0000')).toBe(false)
    expect(isGradientFill('rgba(0,0,0,.5)')).toBe(false)
  })
})

describe('slides whose layers move by themselves', () => {
  it('keeps a theme layer up from line to line rather than building it in again', () => {
    const barIn = bar('theme:bar', { motion: { in: [step({ effect: 'wipe' })], out: [step({ effect: 'wipe' })] } })
    const plan = planHandover(slide('a', [barIn, text('t1', 'Line one')]), slide('b', [barIn, text('t2', 'Line two')]), new Map(), 'cut')
    expect(plan.keys.get('theme:bar')).toBe('theme:bar')
    expect(plan.fadeIn.has('theme:bar')).toBe(false)
    expect(plan.fadeOut.has('theme:bar')).toBe(false)
  })

  it('plays a slide’s own layer’s entrance on every slide, as a new element', () => {
    const own = (id: string, words: string): Layer => text(id, words, { motion: { in: [step({ effect: 'rise', pieces: 'word' })] } })
    const plan = planHandover(slide('a', [own('t1', 'Line one')]), slide('b', [own('t2', 'Line two')]), new Map([['t1', 't1']]), 'cut')
    expect(plan.fadeIn.has('t2')).toBe(true)
    // Not drawn as the last slide's box: a new element, so its entrance plays.
    expect(plan.keys.get('t2')).toBe('t2')
    expect(plan.fadeOut.has('t1')).toBe(true)
  })

  it('still replays an older entrance on every slide', () => {
    const logo = bar('theme:logo', { entrance: 'rise' })
    const plan = planHandover(slide('a', [logo]), slide('b', [logo]), new Map([['theme:logo', 'theme:logo']]), 'fade')
    expect(plan.fadeIn.has('theme:logo')).toBe(true)
    expect(plan.keys.get('theme:logo')).not.toBe('theme:logo')
  })
})
