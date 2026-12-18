/**
 * The browser display has the next slide's pictures before it goes up
 * (zero-latency campaign, 17 Dec 2026).
 *
 * The app's own screens read and decode the next slide's pictures while the
 * slide before it is up (ProgramView), and read in the one after it. The
 * browser display did neither: it wrote each slide's pictures into the page
 * as the slide went up, so a sermon deck's picture was fetched over the
 * network then, and the slide came up with an empty picture until it had
 * arrived and been decoded. What is pinned here:
 *
 *  - the next slide's pictures are read in and decoded while the slide before
 *    it is up;
 *  - the pictures of the slide after the next one are read in, not decoded;
 *  - a verse, with no next slide, reads nothing.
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

/** Every picture the page reads in off the page, and the ones it decodes. */
let read: string[] = []
let decoded: string[] = []
class FakeImage {
  decoding = ''
  private url = ''
  get src(): string {
    return this.url
  }
  set src(value: string) {
    this.url = value
    read.push(value)
  }
  decode(): Promise<void> {
    decoded.push(this.url)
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

/** A deck of four slides, a picture each, from the computer's media. */
const deck: Slide[] = Array.from({ length: 4 }, (_, i) => {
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

afterEach(() => {
  vi.unstubAllGlobals()
  read = []
  decoded = []
})

describe('the browser display reading a deck ahead', () => {
  it('reads in and decodes the next slide’s picture, and reads in the one after it', () => {
    vi.stubGlobal('Image', FakeImage)
    const page = rig()
    page.frame({ content: at(0), next: at(1), afterNext: at(2) })
    expect(decoded).toContain(picture(1))
    expect(read).toEqual(expect.arrayContaining([picture(1), picture(2)]))
    expect(decoded).not.toContain(picture(2))
  })

  it('reads on as the deck moves, and nothing for a verse', () => {
    vi.stubGlobal('Image', FakeImage)
    const page = rig()
    page.frame({ content: at(1), next: at(2), afterNext: at(3) })
    expect(decoded).toContain(picture(2))
    expect(decoded).not.toContain(picture(3))
    const before = read.length
    page.frame({ content: { type: 'scripture', verses: [], ref: 'Book 1:1', translation: 'KJV' }, next: null, afterNext: null })
    expect(read.length).toBe(before)
  })
})
