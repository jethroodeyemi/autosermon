/**
 * A deck that skips a slide paints its picture with it (zero-latency
 * campaign, 17 Dec 2026).
 *
 * The screens read and decode the next slide's pictures while the slide before
 * it is up (8 Oct), but a preacher's deck now and then skips one: that slide
 * went up with its picture still being read, an empty picture first and the
 * picture a frame or more later. Over the 21 replayed services (tag ne17) that
 * was 4 of the 246 deck slides shown. The program now publishes the slide
 * after the next one too (ProgramState.afterNext), and the screens read its
 * pictures in without decoding them, so the picture is in the window when the
 * slide goes up.
 *
 * The program service is the real one, with a stand-in library; the screen is
 * drawn by react-dom into a small stand-in for the DOM, and each picture it
 * reads or decodes off screen is recorded by a stand-in Image.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import type { ServiceContext } from '../../src/main/context'
import type { MediaLayer, ProgramState, ServiceItem, Slide, Verse } from '@shared/types'
import { defaultLayouts, defaultSettings, textSlide } from '@shared/defaults'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  return {
    app: { getPath: () => '', getVersion: () => '0.0.0' },
    dialog: {},
    shell: {},
    nativeImage: {},
    BrowserWindow: class {},
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

// Words are fitted by real layout, which the stand-in has none of: the size asked for is the size given.
vi.mock('@/lib/fit', async (original) => ({
  ...(await original<typeof import('@/lib/fit')>()),
  fitFontSize: (_outer: unknown, _inner: unknown, base: number) => base
}))

/** A deck of five slides, a picture each. */
const url = (i: number): string => `asset://media/deck-${i}.png`
const deck: Slide[] = Array.from({ length: 5 }, (_, i) => {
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
const item: ServiceItem = {
  id: 'deck',
  name: 'Sermon',
  kind: 'presentation',
  color: '#fff',
  themeId: null,
  arrangement: null,
  folderId: null,
  tags: [],
  slides: deck,
  createdAt: 0,
  updatedAt: 0
} as unknown as ServiceItem
const verse: Verse = { ref: 'Book 1:1', bookIndex: 0, book: 'Book', chapter: 1, verse: 1, text: 'words of a verse', translation: 'KJV' }

describe('the program publishing the slide after the next one', () => {
  type Screens = NonNullable<ServiceContext['services']['program']>
  let screens: Screens

  beforeAll(async () => {
    const { default: program } = await import('../../src/main/services/program')
    const settings = defaultSettings()
    const services: Record<string, unknown> = { library: { getItem: (id: string) => (id === item.id ? item : undefined) } }
    program.register({
      settings: () => settings,
      onSettingsChanged: () => () => undefined,
      handle: () => undefined,
      emit: () => undefined,
      toast: () => undefined,
      patchSettings: async () => settings,
      services
    } as unknown as ServiceContext)
    screens = services.program as Screens
  })

  it('is the slide two on from the one up, and nothing past the end, for a verse or when cleared', () => {
    screens.show({ type: 'slide', itemId: 'deck', slideIndex: 0, slide: deck[0]! })
    expect(screens.state().next).toMatchObject({ slideIndex: 1 })
    expect(screens.state().afterNext).toMatchObject({ type: 'slide', itemId: 'deck', slideIndex: 2, slide: { id: 'd2' } })
    screens.show({ type: 'slide', itemId: 'deck', slideIndex: 2, slide: deck[2]! })
    expect(screens.state().afterNext).toMatchObject({ slideIndex: 4, slide: { id: 'd4' } })
    // The slide before the last: a next, and nothing after it.
    screens.show({ type: 'slide', itemId: 'deck', slideIndex: 3, slide: deck[3]! })
    expect(screens.state().next).toMatchObject({ slideIndex: 4 })
    expect(screens.state().afterNext).toBeNull()
    screens.show({ type: 'scripture', verses: [verse], ref: verse.ref, translation: verse.translation })
    expect(screens.state().afterNext).toBeNull()
    screens.clearAll()
    expect(screens.state().afterNext).toBeNull()
  })
})

/* ------------------------------------------ a stand-in for the DOM */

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

/** The pictures read in off screen, and the ones decoded, in order. */
let readUrls: string[] = []
let decodedUrls: string[] = []
class FakeImage {
  decoding = ''
  private url = ''
  get src(): string {
    return this.url
  }
  set src(value: string) {
    this.url = value
    readUrls.push(value)
  }
  decode(): Promise<void> {
    decodedUrls.push(this.url)
    return Promise.resolve()
  }
}

describe('an audience screen reading in the slide after the next one', () => {
  let doc: FakeDocument
  let container: FakeElement
  let act: (fn: () => void | Promise<void>) => Promise<void>
  let root: { render: (el: React.ReactNode) => void; unmount: () => void }
  let ProgramView: typeof import('@/components/slide/ProgramView').ProgramView

  const program = (i: number): ProgramState =>
    ({
      content: { type: 'slide', itemId: 'deck', slideIndex: i, slide: deck[i] },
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
      next: deck[i + 1] ? { type: 'slide', itemId: 'deck', slideIndex: i + 1, slide: deck[i + 1] } : null,
      afterNext: deck[i + 2] ? { type: 'slide', itemId: 'deck', slideIndex: i + 2, slide: deck[i + 2] } : null
    }) as unknown as ProgramState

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
    readUrls = []
    decodedUrls = []
  })

  it('reads in the picture of the slide after the next one, without decoding it', async () => {
    await show(program(0))
    // The next slide's, decoded as before.
    expect(decodedUrls).toContain(url(1))
    // The one after it: read in, so it is in the window if the deck skips to it.
    expect(readUrls).toContain(url(2))
    expect(decodedUrls).not.toContain(url(2))
  })

  it('reads in each slide two on as the deck moves', async () => {
    await show(program(0))
    await show(program(1))
    await show(program(2))
    expect(readUrls).toEqual(expect.arrayContaining([url(2), url(3), url(4)]))
    expect(decodedUrls).not.toContain(url(4))
  })
})
