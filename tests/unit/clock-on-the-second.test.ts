/**
 * The time of day on the screens turns with the wall clock (zero-latency
 * campaign, 17 Dec 2026).
 *
 * The stage's Clock object and a message's {Clock} counted their own second
 * from whenever they were put up, so the time on the platform changed up to a
 * second after the real one, half a second at the mean: the minute turned
 * late, and with seconds shown every second did. Each is now changed as the
 * wall clock's second begins (lib/wallClock.ts).
 *
 * Drawn by react-dom into a small stand-in for the DOM, under a fake clock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import type { ProgramState, StageLayout } from '@shared/types'
import { defaultStageLayouts, textSlide } from '@shared/defaults'
import { formatClock } from '@shared/messages'

// Words are fitted by real layout, which the stand-in has none of: the size asked for is the size given.
vi.mock('@/lib/fit', async (original) => ({
  ...(await original<typeof import('@/lib/fit')>()),
  fitFontSize: (_outer: unknown, _inner: unknown, base: number) => base
}))

const HTML_NS = 'http://www.w3.org/1999/xhtml'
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

class FakeFonts {
  status = 'loaded'
  ready = Promise.resolve()
  addEventListener(): void {}
  removeEventListener(): void {}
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

class FakeResizeObserver {
  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
}

/* ------------------------------------------------- the screens */

let doc: FakeDocument
let container: FakeElement
let act: (fn: () => void | Promise<void>) => Promise<void>
let root: { render: (el: React.ReactNode) => void; unmount: () => void }

const state = {
  content: null,
  media: null,
  props: [],
  messages: [],
  videoInput: null,
  audio: null,
  live: true,
  stageLive: true,
  outputs: [],
  displayId: null,
  scriptureLayoutId: null,
  notesLayoutId: null,
  blackout: false,
  showTimer: false,
  transition: { kind: 'none', duration: 0 },
  stageMessage: null,
  next: null
} as unknown as ProgramState

/** A stage layout of one Clock, in 24 hours with seconds. */
const clockLayout = (): StageLayout => {
  const layout = defaultStageLayouts()[0]
  const clock = layout.objects.find((o) => o.kind === 'clock')!
  return { ...layout, objects: [{ ...clock, clock: { hours: 24, seconds: true } }] }
}

/** Moves the fake clock on, running what falls due. */
const pass = async (ms: number): Promise<void> => act(() => void vi.advanceTimersByTime(ms))
const at = (h: number, m: number, s: number, ms: number): Date => new Date(2026, 11, 17, h, m, s, ms)

beforeAll(async () => {
  doc = new FakeDocument()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('HTMLIFrameElement', class {})
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  vi.stubGlobal('getComputedStyle', () => ({
    width: `${BOX.w}px`,
    height: `${BOX.h}px`,
    boxSizing: 'content-box',
    transform: 'none',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center'
  }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  const client = await import('react-dom/client')
  act = (await import('react')).act as unknown as typeof act
  container = doc.createElement('div')
  doc.body.appendChild(container)
  root = client.createRoot(container as unknown as HTMLElement)
})

afterAll(async () => {
  await act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  await act(() => root.render(null))
})

describe('the stage Clock', () => {
  it('turns its seconds as the wall clock does, not a second after it was put up', async () => {
    const { StageView } = await import('@/components/slide/StageView')
    vi.setSystemTime(at(10, 0, 0, 400))
    await act(() => root.render(React.createElement(StageView, { layout: clockLayout(), state, width: BOX.w, layouts: [] })))
    expect(container.textContent).toContain('10:00:00')
    // 50 ms into the next second.
    await pass(650)
    expect(container.textContent).toContain('10:00:01')
    // And every second after it: still the last one 10 ms before, the new one 50 ms in.
    for (let s = 2; s <= 5; s++) {
      await pass(940)
      expect(container.textContent).toContain(`10:00:0${s - 1}`)
      await pass(60)
      expect(container.textContent).toContain(`10:00:0${s}`)
    }
  })
})

describe('a message’s {Clock}', () => {
  it('turns the minute as the wall clock does', async () => {
    const { SlideView } = await import('@/components/slide/SlideView')
    const slide = textSlide('')
    const layerId = slide.layers[0].id
    vi.setSystemTime(at(10, 0, 59, 400))
    await act(() =>
      root.render(React.createElement(SlideView, { slide, width: BOX.w, message: { layerId, text: 'Now {Clock}', values: {} } }))
    )
    const before = formatClock(at(10, 0, 59, 400))
    expect(container.textContent).toContain(before)
    // 50 ms into the next minute.
    await pass(650)
    expect(container.textContent).toContain(formatClock(at(10, 1, 0, 50)))
    expect(container.textContent).not.toContain(before)
  })
})
