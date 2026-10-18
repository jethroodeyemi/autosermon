/**
 * Props, scrolling text and per-screen layers: the pure parts.
 *
 * The ticker's path is arithmetic, and every screen — the output windows, the
 * operator's preview, the browser display — plays it from the same numbers.
 * These pin the numbers: where the text is at any moment after it went up,
 * that a repeating ticker's loop closes exactly on itself, that the CSS
 * timings reproduce the same positions, and that the browser display's
 * vanilla-JS port agrees with the one the app uses.
 */
import { describe, expect, it } from 'vitest'
import type { ProgramProp, Prop, Slide, TextScroll } from '../../src/shared/types'
import {
  ALL_LAYERS,
  DEFAULT_SCROLL,
  coerceOutputLayers,
  coerceProgramProp,
  coerceScroll,
  featherMask,
  isPropUp,
  nextPropStamp,
  sampleProps,
  scrollAxis,
  scrollOffset,
  scrollPlan,
  scrollTimings,
  scrollingText,
  soundOutputsOf,
  withPropHidden,
  withPropShown,
  withPropToggled
} from '../../src/shared/props'
import { coerceLayer, coerceProp } from '../../src/main/services/formats'
import { displayPage } from '../../src/main/services/server/pages'

const scroll = (over: Partial<TextScroll> = {}): TextScroll => ({ ...DEFAULT_SCROLL, ...over })

/* ------------------------------------------------------------ the path */

describe('scrollPlan and scrollOffset', () => {
  it('a repeating ticker that starts off screen comes in from the right, then loops one copy and gap at a time', () => {
    const plan = scrollPlan(scroll({ direction: 'left', speed: 100, repeat: true, gap: 200, start: 'auto' }), {
      box: 1000,
      content: 300
    })
    expect(plan.axis).toBe('x')
    expect(plan.entrance).toEqual({ from: 1000, to: 0, seconds: 10 })
    expect(plan.loop).toEqual({ from: 0, to: -500, seconds: 5 })
    // Enough copies to cover the box whatever the loop's phase.
    expect(plan.copies * 500).toBeGreaterThanOrEqual(1000 + 500)

    expect(scrollOffset(plan, 0)).toBe(1000)
    expect(scrollOffset(plan, 5)).toBe(500)
    expect(scrollOffset(plan, 10)).toBe(0)
    expect(scrollOffset(plan, 12.5)).toBe(-250)
    // One whole loop later it is back where the loop began.
    expect(scrollOffset(plan, 15)).toBeCloseTo(0, 9)
    expect(scrollOffset(plan, 17.5)).toBeCloseTo(-250, 9)
  })

  it('a repeating ticker that starts on screen loops from the first moment', () => {
    const plan = scrollPlan(scroll({ start: 'visible', speed: 50, gap: 100 }), { box: 800, content: 400 })
    expect(plan.entrance).toBeNull()
    expect(scrollOffset(plan, 0)).toBe(0)
    expect(scrollOffset(plan, 2)).toBe(-100)
  })

  it('without Repeat the text crosses the whole box and leaves before coming round again', () => {
    const plan = scrollPlan(scroll({ repeat: false, start: 'auto', speed: 100 }), { box: 1000, content: 500 })
    expect(plan.copies).toBe(1)
    expect(plan.loop).toEqual({ from: 1000, to: -500, seconds: 15 })
    expect(scrollOffset(plan, 0)).toBe(1000)
    expect(scrollOffset(plan, 10)).toBe(0)
    expect(scrollOffset(plan, 14)).toBe(-400)
    expect(scrollOffset(plan, 15)).toBeCloseTo(1000, 9)
  })

  it('starting on screen without Repeat begins with the text just in view', () => {
    const plan = scrollPlan(scroll({ repeat: false, start: 'visible', speed: 100 }), { box: 1000, content: 500 })
    expect(scrollOffset(plan, 0)).toBeCloseTo(0, 9)
    expect(scrollOffset(plan, 4)).toBeCloseTo(-400, 9)
    // Gone off the left edge at 5 s, and round again from off the right.
    expect(scrollOffset(plan, 4.9999)).toBeCloseTo(-500, 1)
    expect(scrollOffset(plan, 5.0001)).toBeGreaterThan(999)
  })

  it('right and down run the other way, from the other edge', () => {
    const right = scrollPlan(scroll({ direction: 'right', speed: 100, gap: 0 }), { box: 1000, content: 250 })
    expect(right.entrance).toEqual({ from: -1000, to: 0, seconds: 10 })
    expect(right.loop.to).toBe(250)
    const down = scrollPlan(scroll({ direction: 'down', repeat: false, speed: 100 }), { box: 300, content: 900 })
    expect(down.axis).toBe('y')
    expect(down.loop).toEqual({ from: -300, to: 900, seconds: 12 })
    const up = scrollPlan(scroll({ direction: 'up', repeat: false, speed: 100 }), { box: 300, content: 900 })
    expect(up.loop).toEqual({ from: 300, to: -900, seconds: 12 })
  })

  it('never divides by nothing: no speed, no box, no text', () => {
    const plan = scrollPlan(scroll({ speed: 0, gap: 0 }), { box: 0, content: 0 })
    expect(Number.isFinite(plan.loop.seconds)).toBe(true)
    expect(plan.loop.seconds).toBeGreaterThan(0)
    expect(Number.isFinite(scrollOffset(plan, 1e9))).toBe(true)
  })

  it('the CSS timings reproduce scrollOffset from any moment a screen joins', () => {
    const cases: Array<[TextScroll, number, number]> = [
      [scroll({ repeat: true, start: 'auto', speed: 137, gap: 180 }), 1480, 911],
      [scroll({ repeat: true, start: 'visible', speed: 60, gap: 0 }), 600, 240],
      [scroll({ repeat: false, start: 'auto', speed: 90 }), 1920, 2400],
      [scroll({ repeat: false, start: 'visible', direction: 'up', speed: 40 }), 300, 1200]
    ]
    for (const [sc, box, content] of cases) {
      const plan = scrollPlan(sc, { box, content })
      for (const joined of [0, 0.7, 3.2, 11, 64.5, 1000.25]) {
        const t = scrollTimings(plan, joined)
        // What the browser paints `later` seconds after the animations start.
        for (const later of [0, 0.4, 2.9, 17]) {
          let pos = 0
          if (t.entrance && plan.entrance) {
            const local = Math.min(Math.max(later - t.entrance.delay, 0), t.entrance.seconds)
            pos += plan.entrance.from + ((plan.entrance.to - plan.entrance.from) * local) / t.entrance.seconds
          }
          const into = later - t.loop.delay
          const phase = into < 0 ? 0 : (into % t.loop.seconds) / t.loop.seconds
          pos += plan.loop.from + (plan.loop.to - plan.loop.from) * phase
          expect(pos).toBeCloseTo(scrollOffset(plan, joined + later), 6)
        }
      }
    }
  })

  it('a repeating loop closes on itself: one cycle moves exactly one copy and one gap', () => {
    const plan = scrollPlan(scroll({ gap: 123 }), { box: 1000, content: 377.25 })
    expect(Math.abs(plan.loop.to - plan.loop.from)).toBeCloseTo(377.25 + 123, 9)
  })
})

describe('featherMask', () => {
  it('fades each end by its share of the box, across for sideways text and down for upward', () => {
    expect(featherMask(scroll({ featherStart: 0, featherEnd: 0 }))).toBeUndefined()
    expect(featherMask(scroll({ featherStart: 5, featherEnd: 10 }))).toBe(
      'linear-gradient(to right, transparent 0%, #000 5%, #000 90%, transparent 100%)'
    )
    expect(featherMask(scroll({ direction: 'up', featherStart: 20, featherEnd: 0 }))).toContain('to bottom')
    // Clamped: a mask cannot fade past the middle from both ends.
    expect(featherMask(scroll({ featherStart: 90, featherEnd: 90 }))).toContain('#000 50%')
  })
})

describe('scrollingText: Replace line returns', () => {
  const text = 'Welcome\n  Midweek at 7pm  \n\nYouth on Friday'
  it('joins the lines of sideways text with the separator', () => {
    expect(scrollingText(text, scroll({ separator: '•' }))).toBe('Welcome • Midweek at 7pm • Youth on Friday')
  })
  it('runs them on with spaces when there is no separator', () => {
    expect(scrollingText('a\nb', scroll({ separator: '  ' }))).toBe('a   b')
  })
  it('without Replace line returns the lines still run on: sideways text is one line', () => {
    expect(scrollingText('one\ntwo', scroll({ joinLines: false }))).toBe('one two')
  })
  it('leaves upward text, and text that does not scroll, as written', () => {
    expect(scrollingText(text, scroll({ direction: 'up' }))).toBe(text)
    expect(scrollingText(text, scroll({ enabled: false }))).toBe(text)
    expect(scrollingText(text, null)).toBe(text)
  })
})

describe('coerceScroll and a saved text layer', () => {
  it('forces a stored setting into range and keeps only real directions', () => {
    const sc = coerceScroll({ enabled: true, direction: 'sideways', speed: 99999, featherStart: -4, gap: 1e9, separator: 'long separator' })
    expect(sc).toMatchObject({ enabled: true, direction: 'left', speed: 800, featherStart: 0, gap: 2000 })
    expect(sc?.separator.length).toBeLessThanOrEqual(8)
    expect(coerceScroll(null)).toBeNull()
    expect(coerceScroll({ enabled: 'yes' })?.enabled).toBe(false)
  })

  it('a text layer keeps its scrolling through a save, and one without never gains it', () => {
    const withScroll = coerceLayer({ kind: 'text', text: 'x', scroll: { enabled: true, direction: 'right', speed: 50 } })
    expect(withScroll?.kind === 'text' && withScroll.scroll?.direction).toBe('right')
    const without = coerceLayer({ kind: 'text', text: 'x' })
    expect(without && 'scroll' in without).toBe(false)
  })

  it('scrollAxis', () => {
    expect(scrollAxis('left')).toBe('x')
    expect(scrollAxis('down')).toBe('y')
  })
})

/* -------------------------------------------------------------- layers */

describe('coerceOutputLayers', () => {
  it('a screen saved before layers existed paints every layer', () => {
    expect(coerceOutputLayers(undefined)).toEqual(ALL_LAYERS)
    expect(coerceOutputLayers({})).toEqual(ALL_LAYERS)
    expect(coerceOutputLayers('rubbish')).toEqual(ALL_LAYERS)
  })
  it('only an explicit false switches a layer off', () => {
    expect(coerceOutputLayers({ props: false, media: 0, slides: 'no', messages: false })).toEqual({
      videoInput: true,
      media: true,
      slides: true,
      props: false,
      messages: false
    })
  })
})

describe('soundOutputsOf', () => {
  type Screen = Parameters<typeof soundOutputsOf>[0][number]
  const screen = (id: string, extra: Partial<Screen> = {}): Screen => ({ id, enabled: true, blackout: false, layers: ALL_LAYERS, ...extra })
  const all = (): boolean => true
  const every = (id: string | null) => ({ media: id, slides: id, props: id, messages: id })

  it('one screen sounds: the first switched-on audience screen with a window open', () => {
    const outputs = [screen('stage', { role: 'stage' }), screen('off', { enabled: false }), screen('main'), screen('foyer')]
    expect(soundOutputsOf(outputs, all)).toEqual(every('main'))
    expect(soundOutputsOf(outputs, (id) => id !== 'main')).toEqual(every('foyer'))
  })

  it('the screen painting the most layers sounds them all, over one earlier painting fewer', () => {
    const lowerThird = screen('livestream', { layers: { ...ALL_LAYERS, media: false } })
    expect(soundOutputsOf([lowerThird, screen('audience')], all)).toEqual(every('audience'))
    expect(soundOutputsOf([lowerThird], all)).toEqual({ ...every('livestream'), media: null })
    // A layers value from before layers existed paints everything.
    expect(soundOutputsOf([lowerThird, screen('old', { layers: undefined as unknown as Screen['layers'] })], all)).toEqual(every('old'))
  })

  it('a layer is heard only from a screen that paints it', () => {
    // Slides, props and messages on one screen with Media off; the media alone on another.
    const words = screen('words', { layers: { ...ALL_LAYERS, media: false } })
    const wall = screen('wall', { layers: { ...ALL_LAYERS, slides: false, props: false, messages: false } })
    expect(soundOutputsOf([words, wall], all)).toEqual({ media: 'wall', slides: 'words', props: 'words', messages: 'words' })
    expect(soundOutputsOf([wall, words], all)).toEqual({ media: 'wall', slides: 'words', props: 'words', messages: 'words' })
  })

  it('a screen cut on its own hands its sound to one still showing the clip', () => {
    expect(soundOutputsOf([screen('main', { blackout: true }), screen('foyer')], all)).toEqual(every('foyer'))
  })

  it('none when no screen can sound', () => {
    expect(soundOutputsOf([], all)).toEqual(every(null))
    expect(soundOutputsOf([screen('main')], () => false)).toEqual(every(null))
    expect(soundOutputsOf([screen('main', { layers: { ...ALL_LAYERS, media: false, slides: false, props: false, messages: false } })], all)).toEqual(every(null))
  })
})

/* ------------------------------------------------------- program props */

const slide = (id: string): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  transition: { kind: 'fade', duration: 600 },
  layers: []
})
const prop = (id: string, slideId = `${id}-slide`): Pick<Prop, 'id' | 'name' | 'slide'> => ({
  id,
  name: id,
  slide: slide(slideId)
})

describe('the props layer', () => {
  it('stacks in the order props went up, a later one over an earlier one', () => {
    let list: ProgramProp[] = []
    list = withPropShown(list, prop('a'), 1000)
    list = withPropShown(list, prop('b'), 1000)
    list = withPropShown(list, prop('c'), 999)
    expect(list.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    // Stamps strictly increase even within one millisecond, so the order is kept.
    expect(list.map((p) => p.at)).toEqual([1000, 1001, 1002])
    expect(nextPropStamp(list, 5)).toBe(1003)
  })

  it('showing a prop that is up keeps its place and its clock, and takes the new slide', () => {
    let list = withPropShown([], prop('a'), 1000)
    list = withPropShown(list, prop('b'), 2000)
    list = withPropShown(list, prop('a', 'edited'), 9000)
    expect(list.map((p) => p.id)).toEqual(['a', 'b'])
    expect(list[0].at).toBe(1000)
    expect(list[0].slide.id).toBe('edited')
  })

  it('toggles, hides one, and leaves the rest', () => {
    let list = withPropToggled([], prop('a'), 1)
    list = withPropToggled(list, prop('b'), 2)
    expect(isPropUp(list, 'a')).toBe(true)
    list = withPropToggled(list, prop('a'), 3)
    expect(isPropUp(list, 'a')).toBe(false)
    expect(list.map((p) => p.id)).toEqual(['b'])
    expect(withPropHidden(list, 'nope')).toEqual(list)
    // Toggled back on, it goes to the top with a new clock.
    list = withPropToggled(list, prop('a'), 4)
    expect(list.map((p) => p.id)).toEqual(['b', 'a'])
  })

  it('a peer entry no screen could paint is refused', () => {
    expect(coerceProgramProp({ id: 'x', slide: slide('s'), at: 5 })).toMatchObject({ id: 'x', at: 5 })
    expect(coerceProgramProp({ id: 'x', slide: { layers: 'no' } })).toBeNull()
    expect(coerceProgramProp({ slide: slide('s') })).toBeNull()
    expect(coerceProgramProp(null)).toBeNull()
  })
})

describe('the sample props', () => {
  it('are the six shipped designs, transparent, and survive a save', () => {
    const samples = sampleProps(1)
    expect(samples.map((p) => p.id)).toEqual([
      'prop-announcements',
      'prop-lower-third',
      'prop-corner-text',
      'prop-countdown',
      'prop-website',
      'prop-title-card'
    ])
    for (const p of samples) {
      expect(p.slide.background.type).toBe('none')
      // Every layer, scrolling included, reads back exactly as it was written.
      const saved = coerceProp(JSON.parse(JSON.stringify(p)))
      expect(saved?.slide.layers).toEqual(p.slide.layers)
      expect(saved?.slide.background.type).toBe('none')
    }
    // Nothing a church would have to find and replace.
    expect(JSON.stringify(samples)).toContain('Your church')
    const ticker = samples[0].slide.layers.find((l) => l.kind === 'text' && l.scroll?.enabled)
    expect(ticker, 'the announcement ticker scrolls').toBeTruthy()
  })

  it('a prop with no slide is not a prop', () => {
    expect(coerceProp({ id: 'x', name: 'x' })).toBeNull()
    expect(coerceProp({ slide: slide('s') })?.name).toBe('Untitled prop')
  })
})

/* ------------------------------------------------ the browser's port */

/** A named function declaration from the browser display's script, whole. */
const lift = (source: string, name: string): string => {
  const start = source.indexOf(`function ${name}(`)
  if (start < 0) throw new Error(`the display page has no ${name}`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth += 1
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  throw new Error(`${name} never closes`)
}

describe('the browser display plays the same path', () => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const port = new Function(
    [lift(script, 'num'), lift(script, 'sideways'), lift(script, 'joinLines'), lift(script, 'scrollPlan')].join('\n') +
      '\nreturn { scrollPlan: scrollPlan, joinLines: joinLines }'
  )() as {
    scrollPlan: (sc: TextScroll, box: number, content: number) => ReturnType<typeof scrollPlan>
    joinLines: (t: string, sc: TextScroll) => string
  }

  it('scrollPlan agrees with the app', () => {
    const settings: TextScroll[] = [
      scroll(),
      scroll({ start: 'visible', gap: 0 }),
      scroll({ repeat: false }),
      scroll({ repeat: false, start: 'visible', direction: 'right', speed: 33 }),
      scroll({ direction: 'up', repeat: false }),
      scroll({ direction: 'down', gap: 40, speed: 999 })
    ]
    for (const sc of settings) {
      for (const [box, content] of [
        [1480, 911],
        [300, 1200],
        [0, 0]
      ]) {
        expect(port.scrollPlan(sc, box, content)).toEqual(scrollPlan(sc, { box, content }))
      }
    }
  })

  it('Replace line returns agrees with the app', () => {
    for (const sc of [scroll(), scroll({ joinLines: false }), scroll({ separator: '' }), scroll({ direction: 'up' })]) {
      expect(port.joinLines('a\n b \n\nc', sc)).toBe(scrollingText('a\n b \n\nc', sc))
    }
  })
})
