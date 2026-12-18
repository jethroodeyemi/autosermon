/**
 * A verse comes up at its own size in the first frame that shows it
 * (zero-latency campaign, 17 Dec 2026).
 *
 * The audience screen's verse, reference, note and message boxes (ProgramView's
 * FitText) were fitted on the animation frame after the words changed. Verse
 * to verse the boxes stay, so the new verse was painted at the size the last
 * one fitted, cut off by its box or too small, until that frame: one or two
 * frames late at its own size, every time a reading moved on. A slide's words
 * were already fitted before the paint (SlideView's useAutofit); these now are
 * too. A box resized, or a face that arrives, is still fitted on the next frame.
 *
 * Drawn by react-dom into a small stand-in for the DOM (as slide-fit-reveal
 * does); animation frames are held until the test runs them, so anything done
 * before the first one is done before the first paint.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import type { ProgramState, Verse } from '@shared/types'
import { defaultLayouts } from '@shared/defaults'

/* --------------------------------------------- the fit, counted */

const fits = vi.hoisted(() => ({ count: 0 }))
/** What the fit settles on: three quarters of the size asked for, half for a long verse. */
const fitted = (words: number): number => (words > 30 ? 0.5 : 0.75)
vi.mock('@/lib/fit', async (original) => {
  const real = await original<typeof import('@/lib/fit')>()
  return {
    ...real,
    fitFontSize: (_outer: unknown, inner: { style: Record<string, unknown>; textContent: string }, base: number) => {
      fits.count += 1
      const px = base * fitted(inner.textContent.split(/\s+/).filter(Boolean).length)
      inner.style.fontSize = `${px}px`
      return px
    }
  }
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

/** Animation frames asked for and not yet run: the first paint comes after them. */
let frames: Array<() => void> = []
const nextFrame = (): void => {
  const due = frames
  frames = []
  for (const fn of due) fn()
}

/* ------------------------------------------------- the screen */

let doc: FakeDocument
let container: FakeElement
let act: (fn: () => void | Promise<void>) => Promise<void>
let root: { render: (el: React.ReactNode) => void; unmount: () => void }
let ProgramView: typeof import('@/components/slide/ProgramView').ProgramView

const verse = (n: number, words: number): Verse => ({
  ref: `Book 1:${n}`,
  bookIndex: 0,
  book: 'Book',
  chapter: 1,
  verse: n,
  text: Array.from({ length: words }, (_, i) => `word${i}`).join(' '),
  translation: 'KJV'
})

const showing = (v: Verse): ProgramState =>
  ({
    content: { type: 'scripture', verses: [v], ref: v.ref, translation: v.translation },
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
    next: null
  }) as unknown as ProgramState

const layouts = defaultLayouts()
const screen = (state: ProgramState): React.ReactElement =>
  React.createElement(ProgramView, { state, width: BOX.w, layouts, output: null })

/** Every fitted box: FitText's outer element (data-fit) and the words inside it. */
const fitBoxes = (): FakeElement[] => {
  const out: FakeElement[] = []
  const walk = (n: FakeNode): void => {
    if (n instanceof FakeElement && n.hasAttribute('data-fit')) out.push(n)
    for (const c of n.childNodes) walk(c)
  }
  walk(container)
  return out
}
/** The size the words would be painted at now. */
const sizes = (): string[] => fitBoxes().map((b) => String(b.firstElementChild?.style.fontSize ?? ''))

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
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    if (id > 0 && id <= frames.length) frames[id - 1] = () => undefined
  })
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
  await act(() => root.render(null))
  frames = []
})

describe('the audience screen fitting a verse', () => {
  it('fits the first verse before the first frame is painted', async () => {
    const made = await fitsIn(() => root.render(screen(showing(verse(1, 12)))))
    // The verse's box and the reference's, with no frame run yet.
    expect(fitBoxes()).toHaveLength(2)
    expect(made).toBe(2)
    for (const size of sizes()) expect(parseFloat(size)).toBeGreaterThan(0)
    const first = sizes()
    // Nothing left for a frame to change.
    await act(() => nextFrame())
    expect(sizes()).toEqual(first)
  })

  it('fits the next verse before the frame that shows it, not at the size the last one fitted', async () => {
    await act(() => root.render(screen(showing(verse(1, 12)))))
    await act(() => nextFrame())
    const [verseBox] = fitBoxes()
    // The size the verse's box asks for, from the short verse's fit (three quarters of it).
    const asked = parseFloat(sizes()[0]) / 0.75
    expect(asked).toBeGreaterThan(0)
    // The boxes stay verse to verse: only the words change.
    const made = await fitsIn(() => root.render(screen(showing(verse(2, 60)))))
    expect(fitBoxes()[0]).toBe(verseBox)
    expect(made).toBe(2)
    // At its own size before any frame: half, not the three quarters the verse before was fitted to.
    expect(parseFloat(sizes()[0])).toBeCloseTo(asked * 0.5, 5)
    expect(fitBoxes().every((b) => b.dataset.fit === 'settled')).toBe(true)
  })

  it('fits a resized box, and a face that arrives, on the next frame; not a box reported at its own size', async () => {
    await act(() => root.render(screen(showing(verse(3, 20)))))
    await act(() => nextFrame())
    const boxes = [...watching]
    expect(boxes.length).toBeGreaterThanOrEqual(2)
    // Reported at the size it was fitted in (as a box is when it is first watched): nothing to do.
    expect(await fitsIn(() => boxes.forEach((o) => o.report()))).toBe(0)
    expect(await fitsIn(() => nextFrame())).toBe(0)
    // Resized: fitted again on the next frame.
    BOX.w = 800
    try {
      expect(await fitsIn(() => boxes.forEach((o) => o.report()))).toBe(0)
      expect(await fitsIn(() => nextFrame())).toBe(2)
    } finally {
      BOX.w = 640
    }
    // A face landing: fitted again, on the next frame.
    expect(await fitsIn(() => doc.fonts.land('Geist'))).toBe(0)
    expect(await fitsIn(() => nextFrame())).toBe(2)
  })
})
