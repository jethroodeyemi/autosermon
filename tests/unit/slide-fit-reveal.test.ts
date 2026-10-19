/**
 * Going back to Presentation does not fit every card's words again (18 Oct).
 *
 * Presentation is kept, hidden, while another page shows (App.tsx Freeze, a
 * Suspense that never settles), and React runs every layout effect again when
 * it is shown. Each text box's fit ran with it: on a deck of three hundred
 * slides, three hundred searches of real layout in one task, the slowest
 * click left in the app. The fit now runs only when something it depends on
 * has changed: the words, the box, the type, the fit mode, a font arriving.
 *
 * Drawn by react-dom into a small stand-in for the DOM: enough to build the
 * tree, hide and show it, and watch the boxes' ResizeObservers. The fit
 * itself is counted, not measured; in the app each one is up to fourteen
 * forced layouts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React, { Suspense, useSyncExternalStore } from 'react'
import type { ProgramState, Slide, TextLayer } from '@shared/types'
import { defaultStageLayouts, textSlide, timerSlide } from '@shared/defaults'
import type { StageViewProps } from '@/components/slide/StageView'
import { timerDisplay } from '@/lib/format'

/* --------------------------------------------- the fit, counted */

const fits = vi.hoisted(() => ({ count: 0, skipOff: false, facesOff: false }))
vi.mock('@/lib/fit', async (original) => {
  const real = await original<typeof import('@/lib/fit')>()
  return {
    ...real,
    fitFontSize: (_outer: unknown, _inner: unknown, base: number) => {
      fits.count += 1
      return base
    },
    // `skipOff` stands for the code before the skip: every fit asked for is made.
    sameFitInputs: (was: readonly unknown[] | null, now: readonly unknown[]) => !fits.skipOff && real.sameFitInputs(was, now),
    // `facesOff` stands for a skip that did not count the faces that arrived.
    faceLoadsFor: (family: string) => (fits.facesOff ? 0 : real.faceLoadsFor(family))
  }
})

/* ------------------------------------------ a stand-in for the DOM */

const HTML_NS = 'http://www.w3.org/1999/xhtml'
/** Every box's content size, as layout would have it. */
const BOX = { w: 160, h: 90 }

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
  attributes = new Map<string, string>()
  onclick: unknown = null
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
  /** Attribute selectors only, which is all the slide code asks. */
  closest(selector: string): FakeElement | null {
    const name = /^\[([\w-]+)\]$/.exec(selector)?.[1]
    for (let el: FakeElement | null = this; el; el = el.parentElement) if (name && el.hasAttribute(name)) return el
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

/** document.fonts, whose loadingdone a test sends. */
class FakeFonts {
  heard = new Set<(e: Event) => void>()
  addEventListener(_type: string, fn: (e: Event) => void): void {
    this.heard.add(fn)
  }
  removeEventListener(_type: string, fn: (e: Event) => void): void {
    this.heard.delete(fn)
  }
  load(family: string): void {
    for (const fn of [...this.heard]) fn({ fontfaces: [{ family }] } as unknown as Event)
  }
}

/** Every ResizeObserver watching, so a test can resize a box. */
const watching = new Set<FakeResizeObserver>()
let observed = 0
class FakeResizeObserver {
  els: FakeElement[] = []
  constructor(private readonly fn: ResizeObserverCallback) {}
  observe(el: FakeElement): void {
    observed += 1
    this.els.push(el)
    watching.add(this)
  }
  disconnect(): void {
    watching.delete(this)
  }
  unobserve(): void {}
  report(w: number, h: number): void {
    this.fn([{ contentRect: { width: w, height: h } } as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
}

/* ------------------------------------------------- the page */

let doc: FakeDocument
let container: FakeElement
let act: (fn: () => void | Promise<void>) => Promise<void>
let root: { render: (el: React.ReactNode) => void; unmount: () => void }
let SlideView: typeof import('@/components/slide/SlideView').SlideView

/** The deck, as the store would hold it. */
let deck: Slide[] = []
const listeners = new Set<() => void>()
const setDeck = (next: Slide[]): void => {
  deck = next
  for (const l of listeners) l()
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

const Deck: React.FC = () => {
  const slides = useSyncExternalStore(subscribe, () => deck)
  return React.createElement(
    'div',
    null,
    slides.map((slide) => React.createElement(SlideView, { key: slide.id, slide, width: BOX.w, transparency: true, still: true, deferFit: true }))
  )
}
const DECK = React.createElement(Deck)

/** App.tsx's Freeze: hidden as it stands, until it stops being frozen. */
const NEVER = new Promise<never>(() => undefined)
const Freeze: React.FC<{ frozen: boolean; children?: React.ReactNode }> = ({ frozen, children }) => {
  if (frozen) throw NEVER
  return React.createElement(React.Fragment, null, children)
}
const page = (frozen: boolean): React.ReactElement =>
  React.createElement(Suspense, { fallback: null }, React.createElement(Freeze, { frozen }, DECK))

const N = 40
const slides = (n = N): Slide[] => Array.from({ length: n }, (_, i) => textSlide(`line ${i} of song A`, { id: `s${i}` }))
const textOf = (slide: Slide): TextLayer => slide.layers.find((l): l is TextLayer => l.kind === 'text')!

/** How many fits `fn` made. */
const fitsIn = async (fn: () => void): Promise<number> => {
  const before = fits.count
  await act(fn)
  return fits.count - before
}

beforeAll(async () => {
  doc = new FakeDocument()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('HTMLIFrameElement', class {})
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('getComputedStyle', () => ({
    width: `${BOX.w}px`,
    height: `${BOX.h}px`,
    boxSizing: 'content-box',
    transform: 'none'
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // After the stand-in is in place: react-dom decides at load whether it has a DOM.
  const client = await import('react-dom/client')
  act = (await import('react')).act as unknown as typeof act
  ;({ SlideView } = await import('@/components/slide/SlideView'))
  container = doc.createElement('div')
  doc.body.appendChild(container)
  root = client.createRoot(container as unknown as HTMLElement)
})

afterAll(async () => {
  await act(() => root.unmount())
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  fits.skipOff = false
  fits.facesOff = false
  // A fresh deck each time: unmounted, then drawn and fitted once.
  await act(() => root.render(null))
  deck = slides()
  await act(() => root.render(page(false)))
})

describe('showing the kept Presentation again', () => {
  it('fits each card once as the deck is drawn', async () => {
    await act(() => root.render(null))
    deck = slides()
    expect(await fitsIn(() => root.render(page(false)))).toBe(N)
  })

  it('fits nothing again, though every layout effect runs again', async () => {
    const shown = (): unknown => (container.firstChild as FakeElement).style.display
    expect(await fitsIn(() => root.render(page(true)))).toBe(0)
    // Hidden as React hides a suspended page, with every box still in it.
    expect(shown()).toBe('none')
    expect(watching.size).toBe(0)
    const was = observed
    expect(await fitsIn(() => root.render(page(false)))).toBe(0)
    expect(shown()).toBe('')
    // The boxes' observers were set up again: the effects ran, and the fit chose not to.
    expect(observed - was).toBeGreaterThanOrEqual(N)
  })

  it('made every fit again before (the cost removed)', async () => {
    fits.skipOff = true
    await act(() => root.render(page(true)))
    expect(await fitsIn(() => root.render(page(false)))).toBe(N)
  })

  it('fits the card whose words changed while it was hidden, and only that one', async () => {
    await act(() => root.render(page(true)))
    const next = deck.slice()
    const layer = textOf(next[3])
    next[3] = { ...next[3], layers: next[3].layers.map((l) => (l === layer ? { ...layer, text: 'line one of song B' } : l)) }
    await act(() => setDeck(next))
    expect(await fitsIn(() => root.render(page(false)))).toBe(1)
  })

  it('fits every card a theme changed, a change of weight alone included', async () => {
    const bold = deck.map((s) => ({
      ...s,
      layers: s.layers.map((l) => (l.kind === 'text' ? { ...l, style: { ...l.style, fontWeight: 800 } } : l))
    }))
    expect(await fitsIn(() => setDeck(bold))).toBe(N)
    const colour = bold.map((s) => ({
      ...s,
      layers: s.layers.map((l) => (l.kind === 'text' ? { ...l, style: { ...l.style, color: '#ff0000' } } : l))
    }))
    // A colour takes no room: nothing to fit.
    expect(await fitsIn(() => setDeck(colour))).toBe(0)
  })

  it('fits again when a box is resized, not when it reports the size it had', async () => {
    const boxes = [...watching].filter((o) => o.els.some((el) => el.tagName === 'div'))
    expect(await fitsIn(() => boxes.forEach((o) => o.report(BOX.w, BOX.h)))).toBe(0)
    expect(await fitsIn(() => boxes[0].report(BOX.w + 20, BOX.h))).toBeGreaterThanOrEqual(1)
  })

  /*
   * In the app some of a kept page's observers are still watching as it is
   * hidden, and each reported its box at no size. Each of those asked for a
   * fit, and all three hundred ran as Presentation came back, to the sizes
   * the words already had (18 Oct): two thirds of a second, after a media
   * import, to go back to the deck.
   */
  it('fits nothing for a box hidden with its page, nor as it comes back at the size it had', async () => {
    const boxes = [...watching].filter((o) => o.els.some((el) => el.tagName === 'div'))
    expect(boxes.length).toBeGreaterThanOrEqual(N)
    await act(() => root.render(page(true)))
    // Hidden, display: none: every box is at no size.
    expect(await fitsIn(() => boxes.forEach((o) => o.report(0, 0)))).toBe(0)
    expect(await fitsIn(() => root.render(page(false)))).toBe(0)
    expect(await fitsIn(() => boxes.forEach((o) => o.report(BOX.w, BOX.h)))).toBe(0)
  })

  it('fits a box that had no size once it has a new one', async () => {
    const boxes = [...watching].filter((o) => o.els.some((el) => el.tagName === 'div'))
    expect(await fitsIn(() => boxes[0].report(0, 0))).toBe(0)
    expect(await fitsIn(() => boxes[0].report(BOX.w + 20, BOX.h))).toBeGreaterThanOrEqual(1)
    // A box with a width and no height, or the other way, is a resize like any other.
    expect(await fitsIn(() => boxes[1].report(BOX.w, 0))).toBeGreaterThanOrEqual(1)
  })

  it('fits again when the font the words are set in arrives', async () => {
    expect(await fitsIn(() => doc.fonts.load('A face no card uses'))).toBe(0)
    expect(await fitsIn(() => doc.fonts.load('Geist'))).toBe(N)
  })

  it('fits again as it is shown when the font arrived while it was hidden', async () => {
    await act(() => root.render(page(true)))
    // Hidden, the boxes have stopped listening; the face arrives all the same.
    expect(await fitsIn(() => doc.fonts.load('Geist'))).toBe(0)
    expect(await fitsIn(() => root.render(page(false)))).toBe(N)
    // A face no card uses changes nothing.
    await act(() => root.render(page(true)))
    await act(() => doc.fonts.load('A face no card uses'))
    expect(await fitsIn(() => root.render(page(false)))).toBe(0)
  })

  it('left the words fitted in the fallback when the faces were not counted (the fault fixed)', async () => {
    fits.facesOff = true
    await act(() => root.render(null))
    deck = slides()
    await act(() => root.render(page(false)))
    await act(() => root.render(page(true)))
    await act(() => doc.fonts.load('Geist'))
    expect(await fitsIn(() => root.render(page(false)))).toBe(0)
  })
})

describe('a stage picture in the kept Presentation', () => {
  const program = {
    content: { type: 'slide', itemId: 'i1', slideIndex: 0, slide: slides(1)[0] },
    media: null,
    props: [],
    messages: [],
    videoInput: null,
    audio: null,
    live: true,
    outputs: [],
    displayId: null,
    scriptureLayoutId: null,
    notesLayoutId: null,
    blackout: false,
    showTimer: false,
    transition: { kind: 'none', duration: 0 }
  } as unknown as ProgramState
  const stage = (frozen: boolean, StageView: React.FC<StageViewProps>): React.ReactElement =>
    React.createElement(
      Suspense,
      { fallback: null },
      React.createElement(
        Freeze,
        { frozen },
        React.createElement(StageView, { layout: defaultStageLayouts()[0], state: program, width: BOX.w, layouts: [], preview: true, still: true })
      )
    )

  it('fits its words as it is drawn, and not again as it is shown', async () => {
    const { StageView } = await import('@/components/slide/StageView')
    // Current & next: five boxes of words (current, next, clock, message, timer).
    const boxes = defaultStageLayouts()[0].objects.length
    await act(() => root.render(null))
    expect(await fitsIn(() => root.render(stage(false, StageView)))).toBeGreaterThanOrEqual(boxes)
    await act(() => root.render(stage(true, StageView)))
    expect(await fitsIn(() => root.render(stage(false, StageView)))).toBe(0)
    // Before, each box was fitted again.
    fits.skipOff = true
    await act(() => root.render(stage(true, StageView)))
    expect(await fitsIn(() => root.render(stage(false, StageView)))).toBe(boxes)
  })

  it('fits its words again as it is shown when their font arrived while it was hidden', async () => {
    const { StageView } = await import('@/components/slide/StageView')
    const boxes = defaultStageLayouts()[0].objects.length
    await act(() => root.render(null))
    await act(() => root.render(stage(false, StageView)))
    await act(() => root.render(stage(true, StageView)))
    await act(() => doc.fonts.load('Geist'))
    expect(await fitsIn(() => root.render(stage(false, StageView)))).toBe(boxes)
  })

  it('fits them again as it is shown though nothing draws it again', async () => {
    const { StageView } = await import('@/components/slide/StageView')
    const boxes = defaultStageLayouts()[0].objects.length
    // One element throughout: React shows the kept picture without drawing it again, and only its effects run.
    const picture = React.createElement(StageView, { layout: defaultStageLayouts()[0], state: program, width: BOX.w, layouts: [], preview: true, still: true })
    const kept = (frozen: boolean): React.ReactElement =>
      React.createElement(Suspense, { fallback: null }, React.createElement(Freeze, { frozen }, picture))
    await act(() => root.render(null))
    await act(() => root.render(kept(false)))
    await act(() => root.render(kept(true)))
    expect(await fitsIn(() => root.render(kept(false)))).toBe(0)
    await act(() => root.render(kept(true)))
    await act(() => doc.fonts.load('Geist'))
    expect(await fitsIn(() => root.render(kept(false)))).toBe(boxes)
  })
})

describe('a stage screen’s next slide while a countdown runs', () => {
  // The Pictures layout's next-slide picture, alone, so any time drawn is the next slide's own.
  const pictures = defaultStageLayouts()[1]
  const layout = { ...pictures, objects: pictures.objects.filter((o) => o.kind === 'next-slide') }
  const withNext = (slide: Slide): ProgramState =>
    ({
      content: null,
      next: { type: 'slide', itemId: 'i1', slideIndex: 1, slide },
      media: null,
      props: [],
      messages: [],
      outputs: [],
      blackout: false,
      showTimer: false
    }) as unknown as ProgramState
  const tick = async (StageView: React.FC<StageViewProps>, state: ProgramState, seconds: number): Promise<void> =>
    act(() =>
      root.render(
        React.createElement(StageView, { layout, state, width: BOX.w, layouts: [], preview: true, still: true, timerSeconds: seconds, timerActive: true })
      )
    )

  it('is not drawn again each second unless it shows the time', async () => {
    const { StageView } = await import('@/components/slide/StageView')
    // Its words, counted as they are read: each drawing of the slide reads them.
    const plain = slides(2)[1]
    const layer = textOf(plain)
    let reads = 0
    const watched = { ...layer }
    Object.defineProperty(watched, 'text', {
      enumerable: true,
      get: () => {
        reads += 1
        return layer.text
      }
    })
    const next = { ...plain, layers: [watched] }
    // The count sees a drawing: the slide drawn on its own, with each second, reads its words each time.
    await act(() => root.render(null))
    for (const seconds of [300, 299]) {
      const was = reads
      await act(() => root.render(React.createElement(SlideView, { slide: next, width: BOX.w, still: true, timerSeconds: seconds })))
      expect(reads).toBeGreaterThan(was)
    }
    const state = withNext(next)
    await act(() => root.render(null))
    await tick(StageView, state, 300)
    expect(reads).toBeGreaterThan(0)
    const drawn = reads
    await tick(StageView, state, 299)
    await tick(StageView, state, 298)
    expect(reads).toBe(drawn)

    // A slide with the countdown on it counts down with the screen.
    const timed = withNext(timerSlide())
    await act(() => root.render(null))
    await tick(StageView, timed, 300)
    expect(container.textContent).toContain(timerDisplay(300))
    await tick(StageView, timed, 299)
    expect(container.textContent).toContain(timerDisplay(299))
  })
})
