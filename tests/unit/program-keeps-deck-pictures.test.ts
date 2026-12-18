/**
 * A sermon deck's slide that comes back paints at once (zero-latency
 * campaign, 17 Dec 2026).
 *
 * An audience screen reads and decodes the next slide's pictures while the
 * slide before it is up (8 Oct). The slide a verse took the screen from, and
 * the slide before the one up, had their pictures let go with them: when the
 * deck came back after the verse, or the preacher went back one, the picture
 * was decoded again as it was painted, a frame or two late. Over the 21
 * replayed services (tag ne17) that was 54 of the 246 deck slides shown. The
 * last two slides up now keep their pictures decoded, through verses and
 * clears.
 *
 * Drawn by react-dom into a small stand-in for the DOM; each picture the
 * screen decodes off screen is recorded by a stand-in Image.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import type { MediaLayer, ProgramState, Slide, Verse } from '@shared/types'
import { defaultLayouts, textSlide } from '@shared/defaults'

// Words are fitted by real layout, which the stand-in has none of: the size asked for is the size given.
vi.mock('@/lib/fit', async (original) => ({
  ...(await original<typeof import('@/lib/fit')>()),
  fitFontSize: (_outer: unknown, _inner: unknown, base: number) => base
}))

const HTML_NS = 'http://www.w3.org/1999/xhtml'
/** Every box's size, as layout would have it. */
const BOX = { w: 640, h: 360 }

class FakeNode {
  parentNode: FakeNode | null = null
  childNodes: FakeNode[] = []
  constructor(
    public nodeType: number,
    public nodeName: string,
    public ownerDocument: FakeDocument | null
  ) {}
  get parentElement(): FakeElement | null {
    return this.parentNode instanceof FakeElement ? this.parentNode : null
  }
  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null
  }
  get lastChild(): FakeNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null
  }
  get nextSibling(): FakeNode | null {
    const siblings = this.parentNode?.childNodes ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  appendChild(child: FakeNode): FakeNode {
    child.parentNode?.removeChild(child)
    this.childNodes.push(child)
    child.parentNode = this
    return child
  }
  insertBefore(child: FakeNode, before: FakeNode | null): FakeNode {
    if (!before) return this.appendChild(child)
    child.parentNode?.removeChild(child)
    this.childNodes.splice(this.childNodes.indexOf(before), 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child: FakeNode): FakeNode {
    const at = this.childNodes.indexOf(child)
    if (at >= 0) this.childNodes.splice(at, 1)
    child.parentNode = null
    return child
  }
  contains(other: FakeNode | null): boolean {
    for (let n = other; n; n = n.parentNode) if (n === this) return true
    return false
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('')
  }
  set textContent(text: string) {
    for (const c of this.childNodes) c.parentNode = null
    this.childNodes = []
    if (text) this.appendChild(new FakeText(text, this.ownerDocument))
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

class FakeText extends FakeNode {
  constructor(
    public nodeValue: string,
    doc: FakeDocument | null
  ) {
    super(3, '#text', doc)
  }
  get textContent(): string {
    return this.nodeValue
  }
  set textContent(text: string) {
    this.nodeValue = text
  }
}

const makeStyle = (): Record<string, unknown> => {
  const style: Record<string, unknown> = {}
  Object.defineProperties(style, {
    setProperty: { value: (name: string, value: unknown) => (style[name] = value) },
    removeProperty: { value: (name: string) => delete style[name] },
    getPropertyValue: { value: (name: string) => style[name] ?? '' }
  })
  return style
}

class FakeElement extends FakeNode {
  namespaceURI = HTML_NS
  style = makeStyle()
  dataset: Record<string, string> = {}
  attributes = new Map<string, string>()
  constructor(
    public tagName: string,
    doc: FakeDocument
  ) {
    super(1, tagName.toUpperCase(), doc)
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value))
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name)
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }
  closest(): FakeElement | null {
    return null
  }
  get firstElementChild(): FakeElement | null {
    return (this.childNodes.find((c) => c instanceof FakeElement) as FakeElement | undefined) ?? null
  }
  get clientWidth(): number {
    return BOX.w
  }
  get clientHeight(): number {
    return BOX.h
  }
  get offsetWidth(): number {
    return BOX.w
  }
  get offsetHeight(): number {
    return BOX.h
  }
  getBoundingClientRect(): DOMRect {
    return { x: 0, y: 0, left: 0, top: 0, right: BOX.w, bottom: BOX.h, width: BOX.w, height: BOX.h } as DOMRect
  }
  focus(): void {}
}

/** document.fonts: a face arriving is sent by the test. */
class FakeFonts {
  heard = new Set<(e: Event) => void>()
  status = 'loaded'
  ready = Promise.resolve()
  addEventListener(_type: string, fn: (e: Event) => void): void {
    this.heard.add(fn)
  }
  removeEventListener(_type: string, fn: (e: Event) => void): void {
    this.heard.delete(fn)
  }
  land(family: string): void {
    for (const fn of [...this.heard]) fn({ fontfaces: [{ family }] } as unknown as Event)
  }
}

class FakeDocument extends FakeNode {
  documentElement: FakeElement
  body: FakeElement
  head: FakeElement
  activeElement: FakeElement | null = null
  fonts = new FakeFonts()
  constructor() {
    super(9, '#document', null)
    this.documentElement = new FakeElement('html', this)
    this.head = new FakeElement('head', this)
    this.body = new FakeElement('body', this)
    this.appendChild(this.documentElement)
    this.documentElement.appendChild(this.head)
    this.documentElement.appendChild(this.body)
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(tag, this)
  }
  createElementNS(_ns: string, tag: string): FakeElement {
    return new FakeElement(tag, this)
  }
  createTextNode(text: string): FakeText {
    return new FakeText(text, this)
  }
  getElementById(): null {
    return null
  }
}

const watching = new Set<FakeResizeObserver>()
class FakeResizeObserver {
  els: FakeElement[] = []
  constructor(private readonly fn: ResizeObserverCallback) {}
  observe(el: FakeElement): void {
    this.els.push(el)
    watching.add(this)
  }
  disconnect(): void {
    watching.delete(this)
  }
  unobserve(): void {}
  report(): void {
    this.fn([{ contentRect: { width: BOX.w, height: BOX.h } } as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
}

/** The pictures decoded off screen, in order. */
let decodedUrls: string[] = []
class FakeImage {
  decoding = ''
  src = ''
  decode(): Promise<void> {
    decodedUrls.push(this.src)
    return Promise.resolve()
  }
}

/* ------------------------------------------------- the screen */

let doc: FakeDocument
let container: FakeElement
let act: (fn: () => void | Promise<void>) => Promise<void>
let root: { render: (el: React.ReactNode) => void; unmount: () => void }
let ProgramView: typeof import('@/components/slide/ProgramView').ProgramView

/** A deck of four slides, a picture each. */
const url = (i: number): string => `asset://media/deck-${i}.png`
const deck: Slide[] = Array.from({ length: 4 }, (_, i) => {
  const base = textSlide('', { id: `d${i}` })
  const picture: MediaLayer = {
    id: `p${i}`,
    kind: 'image',
    name: 'Picture',
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    assetId: null,
    url: url(i),
    fit: 'contain',
    loop: false,
    autoplay: false,
    muted: true,
    radius: 0
  }
  return { ...base, layers: [picture] }
})

const program = (content: ProgramState['content'], next: ProgramState['next']): ProgramState =>
  ({
    content,
    media: null,
    props: [],
    messages: [],
    videoInput: null,
    audio: null,
    live: true,
    stageLive: false,
    outputs: [],
    displayId: null,
    scriptureLayoutId: null,
    notesLayoutId: null,
    blackout: false,
    showTimer: false,
    // The app's own shows cut.
    transition: { kind: 'none', duration: 0 },
    stageMessage: null,
    next
  }) as unknown as ProgramState

const slideUp = (i: number): ProgramState =>
  program(
    { type: 'slide', itemId: 'deck', slideIndex: i, slide: deck[i] },
    deck[i + 1] ? { type: 'slide', itemId: 'deck', slideIndex: i + 1, slide: deck[i + 1] } : null
  )
const verse: Verse = { ref: 'Book 1:1', bookIndex: 0, book: 'Book', chapter: 1, verse: 1, text: 'words of a verse', translation: 'KJV' }
const verseUp = (): ProgramState => program({ type: 'scripture', verses: [verse], ref: verse.ref, translation: verse.translation }, null)

const layouts = defaultLayouts()
const show = async (state: ProgramState): Promise<void> =>
  act(() => root.render(React.createElement(ProgramView, { state, width: BOX.w, layouts, output: null })))

beforeAll(async () => {
  doc = new FakeDocument()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('HTMLIFrameElement', class {})
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('Image', FakeImage)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  vi.stubGlobal('getComputedStyle', () => ({
    width: `${BOX.w}px`,
    height: `${BOX.h}px`,
    boxSizing: 'content-box',
    transform: 'none',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center'
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const client = await import('react-dom/client')
  act = (await import('react')).act as unknown as typeof act
  ;({ ProgramView } = await import('@/components/slide/ProgramView'))
  container = doc.createElement('div')
  doc.body.appendChild(container)
  root = client.createRoot(container as unknown as HTMLElement)
})

afterAll(async () => {
  await act(() => root.unmount())
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  // A fresh screen each time.
  await act(() => root.render(null))
  decodedUrls = []
})

describe('an audience screen keeping a deck’s pictures decoded', () => {
  it('reads the next slide’s picture before it goes up, as before', async () => {
    await show(slideUp(1))
    expect(decodedUrls).toContain(url(2))
  })

  it('keeps the picture of the slide a verse took the screen from', async () => {
    await show(slideUp(1))
    await show(verseUp())
    // Decoded off screen and held while the verse is up, so the deck slide paints at once when it comes back.
    expect(decodedUrls).toContain(url(1))
    const before = decodedUrls.length
    await show(slideUp(1))
    // Already held: not read again.
    expect(decodedUrls.slice(before)).not.toContain(url(1))
  })

  it('keeps the picture of the slide before the one up, for going back one', async () => {
    await show(slideUp(1))
    await show(slideUp(2))
    expect(decodedUrls).toContain(url(1))
    const before = decodedUrls.length
    await show(slideUp(1))
    expect(decodedUrls.slice(before)).not.toContain(url(1))
  })

  it('keeps two slides’ pictures, not every slide shown', async () => {
    for (const i of [0, 1, 2, 3]) await show(slideUp(i))
    const before = decodedUrls.length
    // Slide 1 was up two slides ago and has been let go: going back to it reads it again.
    await show(slideUp(1))
    expect(decodedUrls.slice(before)).toContain(url(1))
  })
})
