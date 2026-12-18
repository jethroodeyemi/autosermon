/**
 * The browser display takes a cleared slide down at once, as the screens in
 * the room do.
 *
 * A clear is published with the program's default fade (program.ts
 * clearing()). The app's screens bring nothing in for a cleared screen and
 * take the slide down on the next frame; the browser display faded the old
 * scene out over that 220 ms, so a page pointed at the livestream still showed
 * the slide a fifth of a second after the room's screens were empty. What is
 * pinned here:
 *
 *  - a clear takes the scene down with no fade;
 *  - a slide put up still comes in the way it was sent.
 */
import { describe, expect, it } from 'vitest'
import { displayPage } from '../../src/main/services/server/pages'
import { textSlide } from '../../src/shared/defaults'
import type { ProgramContent, Slide } from '../../src/shared/types'

/** An element that keeps what the page writes into it and answers every query with nothing. */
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

/** The display page's own script, run against a stand-in browser. */
const rig = () => {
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
  const timeouts: number[] = []
  const win = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: () => undefined,
    setTimeout: (_fn: () => void, ms: number) => {
      timeouts.push(ms)
      return timeouts.length
    },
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
  const scene = (id: string) => nodes.get(id) as { style: Record<string, string>; innerHTML: string }
  return {
    /** A program frame, and how long each scene then takes to change. */
    frame: (content: ProgramContent | null, transition: { kind: string; duration: number }): { s0: string; s1: string } => {
      socket.onmessage?.({ data: JSON.stringify({ ch: 'program', data: { state: { live: true, blackout: false, content, transition }, display: {} } }) })
      return { s0: scene('s0').style.transitionDuration, s1: scene('s1').style.transitionDuration }
    }
  }
}

const slide: Slide = { ...textSlide('first line'), id: 'a1' }
const next: Slide = { ...textSlide('second line'), id: 'a2' }
const fade = { kind: 'fade', duration: 220 }

describe('a clear on the browser display', () => {
  it('takes the slide down with no fade', () => {
    const page = rig()
    expect(page.frame({ type: 'slide', itemId: 'song', slideIndex: 0, slide }, fade)).toEqual({ s0: '220ms', s1: '220ms' })
    // What clearing() publishes: nothing, with the default fade.
    expect(page.frame(null, fade)).toEqual({ s0: '0ms', s1: '0ms' })
  })

  it('leaves a slide coming in as it was sent', () => {
    const page = rig()
    page.frame({ type: 'slide', itemId: 'song', slideIndex: 0, slide }, fade)
    expect(page.frame({ type: 'slide', itemId: 'song', slideIndex: 1, slide: next }, fade)).toEqual({ s0: '220ms', s1: '220ms' })
    expect(page.frame({ type: 'slide', itemId: 'song', slideIndex: 0, slide }, { kind: 'none', duration: 0 })).toEqual({ s0: '0ms', s1: '0ms' })
  })
})
