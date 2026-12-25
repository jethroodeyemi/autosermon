/**
 * How props and messages come up and go (shared/overlay-transition.ts).
 *
 * On 24 Dec the owner asked what the slider under Messages and Props was for,
 * "if i cant even choose and preview the type of transition". It set the
 * length of a fade, for both at once. Each has a type, a length and a side of
 * its own now, drawn for what is moving: a notice in a corner slides in from
 * just out of sight, not from a whole screen away.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_OVERLAY_TRANSITION, defaultSettings } from '../../src/shared/defaults'
import {
  OVERLAY_TRANSITIONS,
  TRANSITION_SIDES,
  overlayAnimation,
  overlayMotion,
  overlayMove,
  overlayStyle,
  transitionMs,
  transitionText
} from '../../src/shared/overlay-transition'
import { motionKeyframes } from '../../src/shared/motion'
import { overlayMoves } from '../../src/main/services/server/display'
import { migrateSettings } from '../../src/main/services/settings'
import type { Layer, OverlayTransition, ProgramState, Slide } from '../../src/shared/types'

const box = (rect: Layer['rect'], more: Partial<Layer> = {}): Layer =>
  ({ id: `l${rect.x}`, kind: 'shape', name: 'Bar', rect, rotation: 0, opacity: 1, visible: true, locked: false, shape: 'rectangle', fill: '#c00', stroke: null, radius: 0, ...more }) as Layer

const slide = (layers: Layer[], background: Slide['background'] = { type: 'none', value: '' }): Slide => ({
  id: 's',
  kind: 'text',
  background,
  transition: { kind: 'fade', duration: 600 },
  layers
})

const t = (kind: OverlayTransition['kind'], more: Partial<OverlayTransition> = {}): OverlayTransition => ({ kind, duration: 500, side: 'left', ...more })

/** A notice in the lower left: 40 to 960 across, 800 to 1040 down (with its shadow's room, 0 to 1000 and 760 to 1080). */
const notice = slide([box({ x: 40, y: 800, w: 920, h: 240 })])

describe('a transition', () => {
  it('is a cut with no type or no length, and says what it is in words', () => {
    expect(overlayMove(t('none'), notice, false)).toEqual({})
    expect(overlayMove(t('slide', { duration: 0 }), notice, true)).toEqual({})
    expect(transitionMs(t('none', { duration: 900 }))).toBe(0)
    expect(transitionText(t('none', { duration: 900 }))).toBe('None')
    expect(transitionText(t('slide', { duration: 600 }))).toBe('Slide, 0.6 s')
    expect(transitionText(DEFAULT_OVERLAY_TRANSITION)).toBe('Fade, 0.6 s')
  })

  it('has keyframes for each type both ways: one told to run in reverse does not start again', () => {
    const css = motionKeyframes()
    for (const { kind } of OVERLAY_TRANSITIONS) {
      if (kind === 'none') continue
      const [up, away] = [overlayAnimation(t(kind), false)!, overlayAnimation(t(kind), true)!]
      expect(up).toMatch(new RegExp(`^ov-${kind}-in 500ms .+ both$`))
      expect(away).toMatch(new RegExp(`^ov-${kind}-out 500ms .+ both$`))
      for (const name of [up, away].map((a) => a.split(' ')[0])) expect(css, name).toContain(`@keyframes ${name}{`)
    }
  })

  it('slides in from just past the edge it comes from', () => {
    const away = (side: OverlayTransition['side']): string => overlayMove(t('slide', { side }), notice, false)['--ov-away']
    // Its right edge is 1000 of 1920 across: that far left, and it is out of sight.
    expect(away('left')).toBe('translateX(-52.1%)')
    expect(away('right')).toBe('translateX(100%)')
    expect(away('top')).toBe('translateY(-100%)')
    // Its top is 760 of 1080 down.
    expect(away('bottom')).toBe('translateY(29.6%)')
  })

  it('wipes across its own box, not the empty screen beside it', () => {
    const wipe = (side: OverlayTransition['side']): string[] => {
      const move = overlayMove(t('wipe', { side }), notice, false)
      return [move['--ov-none'], move['--ov-whole']]
    }
    expect(wipe('left')).toEqual(['inset(0 100% 0 0)', 'inset(0 47.9% 0 0)'])
    expect(wipe('right')).toEqual(['inset(0 0 0 52.1%)', 'inset(0 0 0 0%)'])
    expect(wipe('top')).toEqual(['inset(0 0 29.6% 0)', 'inset(0 0 0% 0)'])
    expect(wipe('bottom')).toEqual(['inset(100% 0 0 0)', 'inset(70.4% 0 0 0)'])
  })

  it('zooms about its own middle, and blurs in proportion to the screen', () => {
    expect(overlayMove(t('zoom'), notice, false)['transform-origin']).toBe('26% 85.2%')
    expect(overlayMove(t('blur'), notice, false)['--ov-blur']).toBe('24px')
    expect(overlayMove(t('blur'), notice, false, 0.1)['--ov-blur']).toBe('2.4px')
    expect(overlayMove(t('blur'), notice, false, 0.01)['--ov-blur']).toBe('1px')
  })

  it('counts a turned layer by what it covers, no hidden one, and the whole screen behind a background', () => {
    const upright = slide([box({ x: 860, y: 40, w: 200, h: 1000 }, { rotation: 90 })])
    // Turned a quarter, it lies 460 to 1460 across.
    expect(overlayMove(t('slide', { side: 'left' }), upright, false)['--ov-away']).toBe('translateX(-78.1%)')
    const hidden = slide([...notice.layers, box({ x: 1500, y: 0, w: 400, h: 100 }, { visible: false })])
    expect(overlayMove(t('slide', { side: 'left' }), hidden, false)).toEqual(overlayMove(t('slide', { side: 'left' }), notice, false))
    const filled = slide(notice.layers, { type: 'solid', value: '#000' })
    expect(overlayMove(t('slide', { side: 'left' }), filled, false)['--ov-away']).toBe('translateX(-100%)')
    expect(overlayMove(t('slide', { side: 'left' }), slide([]), false)['--ov-away']).toBe('translateX(-100%)')
  })
})

describe('what the browser display is told', () => {
  const state = (over: Partial<ProgramState>): ProgramState => ({ props: [], messages: [], ...over }) as ProgramState
  const animated = slide([
    box({ x: 40, y: 800, w: 920, h: 240 }, { motion: { in: [{ effect: 'fade', delay: 0, duration: 400, ease: 'smooth' }], out: [], loop: null } } as never)
  ])

  it('is each one up, its way in and out by its layer’s own transition', () => {
    const moves = overlayMoves(
      state({
        props: [{ id: 'p', name: 'Logo', at: 5, slide: notice }] as never,
        messages: [{ id: 'm', name: 'Car', at: 7, slide: notice }] as never,
        propsTransition: t('slide', { side: 'bottom' }),
        messagesTransition: t('none')
      })
    )
    expect(moves).toEqual({
      'p:5': {
        up: 'animation:ov-slide-in 500ms cubic-bezier(0.33, 1, 0.68, 1) both;--ov-away:translateY(29.6%)',
        away: 'animation:ov-slide-out 500ms cubic-bezier(0.32, 0, 0.67, 0) both;--ov-away:translateY(29.6%)',
        ms: 500
      },
      'm:7': { up: '', away: '', ms: 0 }
    })
    expect(moves['p:5'].up).toBe(overlayStyle(t('slide', { side: 'bottom' }), notice, false))
    expect(overlayMoves(null)).toEqual({})
  })

  it('fades one whose layers move by themselves, which the page does not take out', () => {
    expect(overlayMotion(animated).own).toBe(true)
    expect(overlayMotion(notice)).toEqual({ own: false, exitMs: 0 })
    const moves = overlayMoves(state({ props: [{ id: 'p', name: 'Lower third', at: 5, slide: animated }] as never, propsTransition: t('slide') }))
    expect(moves['p:5'].up).toBe('animation:ov-fade-in 500ms ease both')
  })
})

describe('settings migration 7: a transition for each', () => {
  const kept = (data: Record<string, unknown>): Record<string, unknown> => migrateSettings({ version: 7, ...data })

  it('starts both out with the one length there was', () => {
    expect(kept({ props: { fadeMs: 1200 } })).toEqual({
      version: defaultSettings().version,
      props: { transition: { kind: 'fade', duration: 1200 } },
      messages: { transition: { kind: 'fade', duration: 1200 } }
    })
    // At nothing it was a cut.
    expect(kept({ props: { fadeMs: 0 } })).toMatchObject({ props: { transition: { kind: 'none' } }, messages: { transition: { kind: 'none' } } })
  })

  it('leaves a file without one to the defaults, which are the fade there was', () => {
    expect(kept({ ui: { theme: 'light' } })).toEqual({ version: defaultSettings().version, ui: { theme: 'light' } })
    expect(kept({ props: 'broken' })).toEqual({ version: defaultSettings().version, props: 'broken' })
    for (const layer of ['props', 'messages'] as const) expect(defaultSettings()[layer].transition).toEqual({ kind: 'fade', duration: 600, side: 'bottom' })
    expect(TRANSITION_SIDES).toEqual(['left', 'right', 'top', 'bottom'])
  })
})
