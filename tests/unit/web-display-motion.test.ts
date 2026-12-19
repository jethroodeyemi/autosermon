/**
 * The browser display (an OBS browser source on the stream) plays a layer's
 * entrance as the app's screens do (shared/motion.ts): each step in a box of
 * its own, nested, so a wipe and a scale add up; a wipe's tail behind its
 * edge; its own curve, distance, size and angle; kept inside its box when it
 * says so; and its loop once the entrance is over.
 */
import { describe, expect, it } from 'vitest'
import { displayPage } from '../../src/main/services/server/pages'
import { defaultTextStyle } from '../../src/shared/defaults'
import type { Layer, MotionStep, ProgramContent, Slide } from '../../src/shared/types'

const element = (): Record<string, unknown> => ({
  style: {},
  innerHTML: '',
  textContent: '',
  firstChild: { textContent: '' },
  classList: { add: () => undefined, remove: () => undefined },
  querySelectorAll: () => [],
  querySelector: () => null,
  setAttribute: () => undefined,
  getAttribute: () => null,
  appendChild: () => undefined,
  insertAdjacentHTML: () => undefined,
  offsetHeight: 0
})

/** What the page paints for a slide up live. */
const paint = (slide: Slide): string => {
  const html = displayPage({ version: 'test', display: {} })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const nodes = new Map<string, Record<string, unknown>>()
  const doc = {
    getElementById: (id: string) => nodes.get(id) ?? nodes.set(id, element()).get(id),
    querySelectorAll: () => [],
    addEventListener: () => undefined,
    documentElement: { contains: () => true },
    body: element(),
    hidden: false
  }
  const win = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: () => undefined,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    setInterval: () => 0,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined
  }
  let socket: { onmessage?: (ev: { data: string }) => void } = {}
  function FakeSocket(this: typeof socket): void {
    socket = this
  }
  FakeSocket.prototype.send = () => undefined
  FakeSocket.prototype.close = () => undefined
  new Function('window', 'document', 'location', 'WebSocket', 'navigator', script)(win, doc, { protocol: 'http:', host: 'test' }, FakeSocket, {})
  const content: ProgramContent = { type: 'slide', itemId: 'look', slideIndex: 0, slide }
  const state = { live: true, blackout: false, content, transition: { kind: 'none', duration: 0 } }
  socket.onmessage?.({ data: JSON.stringify({ ch: 'program', data: { state, display: {} } }) })
  const scenes = [nodes.get('s0')!, nodes.get('s1')!]
  return String(scenes.find((s) => s.innerHTML !== '')?.innerHTML ?? '')
}

const step = (over: Partial<MotionStep>): MotionStep => ({ effect: 'fade', delay: 0, duration: 500, ease: 'smooth', ...over })

const panel = (motion: Layer['motion'], extra: Partial<Layer> = {}): Layer =>
  ({
    id: 'panel',
    kind: 'shape',
    name: 'Panel',
    rect: { x: 100, y: 800, w: 900, h: 180 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    shape: 'rectangle',
    fill: '#224466',
    stroke: null,
    radius: 0,
    motion,
    ...extra
  }) as Layer

const on = (layers: Layer[]): Slide => ({ id: 's1', kind: 'text', background: { type: 'none', value: '' }, transition: { kind: 'none', duration: 0 }, layers })

/** The animations painted, outermost first. */
const animations = (html: string): string[] => [...html.matchAll(/animation:([^;"]+)/g)].map((m) => m[1].trim())

describe('motion on the browser display', () => {
  it('draws each step in a box of its own, outermost first, by the app’s numbers', () => {
    const html = paint(
      on([
        panel({
          in: [
            step({ effect: 'wipe', side: 'left', duration: 500, trail: 200, ease: 'custom', curve: [0, 0.4, 0.3, 1] }),
            step({ effect: 'scale', side: 'bottom-left', delay: 100, duration: 400, size: 0.5 })
          ]
        })
      ])
    )
    expect(animations(html)).toEqual([
      'mo-wipe-left 500ms cubic-bezier(0,0.4,0.3,1) 0ms 1 normal both',
      'mo-tail-left 500ms cubic-bezier(0,0.4,0.3,1) 200ms 1 normal both',
      'mo-scale 400ms cubic-bezier(0.33, 1, 0.68, 1) 100ms 1 normal both'
    ])
    expect(html).toContain('transform-origin:left bottom;--mo-size:0.5;')
    // The box is where the layer is, so a wipe cuts by its own size.
    expect(html).toContain('left:100px;top:800px;width:900px;height:180px;')
    // Every keyframe it names is in the page.
    const page = displayPage({ version: 'test', display: {} })
    for (const name of ['mo-wipe-left', 'mo-tail-left', 'mo-scale']) expect(page).toContain(`@keyframes ${name}{`)
  })

  it('moves a step as far as it says, turns it as far as it says, and keeps it in its box', () => {
    const html = paint(
      on([
        panel({ in: [step({ effect: 'slide', side: 'right', distance: 300, clip: true }), step({ effect: 'rise', distance: 30 }), step({ effect: 'turn', angle: 45 })] })
      ])
    )
    expect(animations(html).map((a) => a.split(' ')[0])).toEqual(['mo-move-right', 'mo-rise', 'mo-turn'])
    expect(html).toContain('--mo-dist:300px;')
    expect(html).toContain('--mo-travel:30px;')
    expect(html).toContain('--mo-angle:45deg;')
    expect(html).toContain('height:180px;overflow:hidden;')
  })

  it('plays one step alone, as the first files had it', () => {
    const old = panel(undefined)
    ;(old as unknown as { motion: unknown }).motion = { in: { effect: 'wipe', side: 'top', delay: 0, duration: 300, ease: 'snappy' } }
    expect(animations(paint(on([old])))).toEqual(['mo-wipe-top 300ms cubic-bezier(0.16, 1, 0.3, 1) 0ms 1 normal both'])
  })

  it('loops once its entrance is over', () => {
    const html = paint(on([panel({ in: [step({ effect: 'fade', duration: 400, delay: 300 })], loop: { effect: 'float', period: 3000 } })]))
    // The loop goes outside the steps, so it moves what they have brought in.
    expect(animations(html)).toEqual(['mo-fade 400ms cubic-bezier(0.33, 1, 0.68, 1) 300ms 1 normal both', 'mo-loop-float 3000ms ease-in-out 700ms infinite both'])
    expect(html).toContain('--mo-float:10px;')
  })

  it('shines with a bright copy seen through a moving band, but never draws a camera twice', () => {
    const html = paint(on([panel({ loop: { effect: 'shine', period: 2500 } })]))
    expect(animations(html)).toEqual(['mo-loop-shine 2500ms linear 0ms infinite both'])
    expect(html).toContain('filter:brightness(1.9) saturate(1.1);')
    expect(html.match(/#224466/g)).toHaveLength(2)
    const cam = paint(
      on([
        {
          id: 'cam',
          kind: 'videoInput',
          name: 'Camera',
          rect: { x: 0, y: 0, w: 960, h: 540 },
          rotation: 0,
          opacity: 1,
          visible: true,
          locked: false,
          inputId: 'camera-1',
          fit: 'cover',
          motion: { loop: { effect: 'shine', period: 2500 } }
        } as Layer
      ])
    )
    expect(cam).not.toContain('mo-loop-shine')
  })

  it('brings words in whole', () => {
    const words = {
      id: 't',
      kind: 'text',
      name: 'Text',
      rect: { x: 160, y: 700, w: 1600, h: 200 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text: 'Seek first the kingdom',
      style: defaultTextStyle({ fontSize: 72 }),
      highlights: [],
      linkedKey: null,
      motion: { in: [step({ effect: 'rise', pieces: 'word', stagger: 60 })] }
    } as Layer
    const html = paint(on([words]))
    expect(animations(html)).toEqual(['mo-rise 500ms cubic-bezier(0.33, 1, 0.68, 1) 0ms 1 normal both'])
    expect(html).toContain('Seek first the kingdom')
  })
})
