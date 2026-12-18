/**
 * The browser display keeps a deck's pictures decoded as the app's screens
 * do (zero-latency campaign, 17 Dec 2026).
 *
 * The app's own screens keep the pictures of the last two slides up decoded,
 * through verses and clears (ProgramView). The browser display let a slide's
 * pictures go as the slide came down, so a deck slide that came back after a
 * verse, or the one the preacher went back to, was decoded again as it went
 * up. What is pinned here:
 *
 *  - the slide a verse took the screen from comes back without being read again;
 *  - the slide before the one up is kept for going back one;
 *  - only two slides are kept, not every slide shown.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { displayPage } from '../../src/main/services/server/pages'
import { textSlide } from '../../src/shared/defaults'
import type { MediaLayer, ProgramContent, Slide } from '../../src/shared/types'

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

/** Every picture the page decodes off the page. */
let decoded: string[] = []
class FakeImage {
  decoding = ''
  src = ''
  decode(): Promise<void> {
    decoded.push(this.src)
    return Promise.resolve()
  }
}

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
  return {
    frame: (state: Record<string, unknown>): void => {
      socket.onmessage?.({ data: JSON.stringify({ ch: 'program', data: { state: { live: true, blackout: false, transition: { kind: 'none', duration: 0 }, ...state }, display: {} } }) })
    }
  }
}

/** A deck of five slides, a picture each, from the computer's media. */
const deck: Slide[] = Array.from({ length: 5 }, (_, i) => {
  const picture: MediaLayer = {
    id: `p${i}`,
    kind: 'image',
    name: 'Picture',
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: `pic-${i}`,
    url: '',
    fit: 'contain',
    loop: false,
    autoplay: false,
    muted: true,
    radius: 0
  }
  return { ...textSlide('', { id: `d${i}` }), layers: [picture] }
})
const at = (i: number): ProgramContent | null => (deck[i] ? { type: 'slide', itemId: 'deck', slideIndex: i, slide: deck[i] } : null)
const picture = (i: number): string => `/asset/pic-${i}`
/** Slide i up, with the program's next and after-next. */
const slideUp = (i: number): Record<string, unknown> => ({ content: at(i), next: at(i + 1), afterNext: at(i + 2) })
const verseUp = (): Record<string, unknown> => ({ content: { type: 'scripture', verses: [], ref: 'Book 1:1', translation: 'KJV' }, next: null, afterNext: null })

afterEach(() => {
  vi.unstubAllGlobals()
  decoded = []
})

describe('the browser display keeping a deck’s pictures decoded', () => {
  it('keeps the picture of the slide a verse took the screen from', () => {
    vi.stubGlobal('Image', FakeImage)
    const page = rig()
    page.frame(slideUp(1))
    page.frame(verseUp())
    // Decoded off the page and held while the verse is up.
    expect(decoded).toContain(picture(1))
    const before = decoded.length
    page.frame(slideUp(1))
    // Already held: not decoded again.
    expect(decoded.slice(before)).not.toContain(picture(1))
  })

  it('keeps the picture of the slide before the one up, for going back one', () => {
    vi.stubGlobal('Image', FakeImage)
    const page = rig()
    page.frame(slideUp(1))
    page.frame(slideUp(2))
    expect(decoded).toContain(picture(1))
    const before = decoded.length
    page.frame(slideUp(1))
    expect(decoded.slice(before)).not.toContain(picture(1))
  })

  it('keeps two slides’ pictures, not every slide shown', () => {
    vi.stubGlobal('Image', FakeImage)
    const page = rig()
    for (const i of [0, 1, 2, 3]) page.frame(slideUp(i))
    const before = decoded.length
    // Slide 1 was up two slides ago and has been let go: going back to it decodes it again.
    page.frame(slideUp(1))
    expect(decoded.slice(before)).toContain(picture(1))
  })
})
