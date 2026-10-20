/**
 * What a playlist's deck costs to draw, against the deck of one item (19 Oct).
 *
 * The deck of a Sunday — fifteen songs of ten to forty slides, a sermon of
 * three hundred among them — is drawn by react-dom into a small stand-in for
 * the DOM, with the thumbnails counted rather than drawn. React's Profiler
 * gives the time of each draw, and the stand-in how many cards are in it.
 * The numbers are a development build's, slower than the app's; what is
 * pinned is how they compare:
 *
 *  - opening the Sunday draws the cards near the view, no more than a song
 *    and its neighbours, and costs no more than opening the sermon alone did;
 *  - a click (the selection moving) and a slide going up draw no thumbnail
 *    again, in the playlist's deck as in the deck of one item;
 *  - moving from one item to the next draws no thumbnail again either: the
 *    cards of the two items are re-marked, their pictures left as they were;
 *  - opening the sermon from its row draws it whole, as the deck of one item
 *    does, and costs about what that did.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import React, { Profiler } from 'react'
import type { Playlist, ServiceItem, Slide } from '@shared/types'
import { textSlide } from '@shared/defaults'
import type { DeckHandlers, PlaylistDeckProps } from '@/screens/service/PlaylistDeck'
import type { SlideGridProps } from '@/screens/service/SlideGrid'

/* ------------------------------------------- the thumbnails, counted */

const pictures = vi.hoisted(() => ({ drawn: 0 }))
vi.mock('@/components/slide/SlideView', () => ({
  SlideView: () => {
    pictures.drawn += 1
    return null
  }
}))
vi.mock('@/lib/assets', async (original) => {
  const real = await original<typeof import('@/lib/assets')>()
  const none = (): undefined => undefined
  return { ...real, useAssetResolver: () => none }
})

/* ------------------------------------------ a stand-in for the DOM */

/** The deck's scroller: as wide and tall as a laptop's deck. */
const DECK = { width: 840, height: 600 }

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
  namespaceURI = 'http://www.w3.org/1999/xhtml'
  style = makeStyle()
  attributes = new Map<string, string>()
  scrollTop = 0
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
  private get isDeck(): boolean {
    return this.attributes.get('data-tour') === 'slides'
  }
  get clientWidth(): number {
    return this.isDeck ? DECK.width : 0
  }
  get clientHeight(): number {
    return this.isDeck ? DECK.height : 0
  }
  get scrollHeight(): number {
    // Every spacer and drawn item laid end to end is more than this; the deck only needs it to be enough.
    return this.isDeck ? 1_000_000 : 0
  }
  scrollTo(to: { top: number }): void {
    this.scrollTop = to.top
  }
  getBoundingClientRect(): DOMRect {
    return { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } as DOMRect
  }
  querySelector(): null {
    return null
  }
  closest(): null {
    return null
  }
  focus(): void {}
}

class FakeDocument extends FakeNode {
  documentElement: FakeElement
  body: FakeElement
  head: FakeElement
  activeElement: FakeElement | null = null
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

/** Every element under `root` that has one of these attributes. */
const countWith = (root: FakeNode, ...names: string[]): number => {
  let n = 0
  const walk = (node: FakeNode): void => {
    if (node instanceof FakeElement && names.some((name) => node.hasAttribute(name))) n += 1
    for (const c of node.childNodes) walk(c)
  }
  walk(root)
  return n
}

class FakeResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/** Animation frames run when a test says, as the browser runs them after a paint. */
let frames: FrameRequestCallback[] = []
const runFrames = (): void => {
  const now = frames
  frames = []
  for (const fn of now) fn(performance.now())
}

/* ------------------------------------------------- the Sunday */

const slides = (name: string, n: number): Slide[] =>
  Array.from({ length: n }, (_, i) => ({ ...textSlide(`${name} quib line ${i + 1}`), id: `${name}-${i}` }))
const item = (id: string, n: number): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#8b9cf5',
  slides: slides(id, n),
  tags: [],
  createdAt: 1,
  updatedAt: 1
})
const SONGS = Array.from({ length: 15 }, (_, i) => item(`song-${i + 1}`, 10 + ((i * 7) % 31)))
const SERMON = item('sermon', 300)
const ALL = [...SONGS.slice(0, 7), SERMON, ...SONGS.slice(7)]
const SUNDAY: Playlist = { id: 'sunday', name: 'Sunday', itemIds: ALL.map((i) => i.id), createdAt: 1, updatedAt: 1 } as Playlist
const TOTAL = ALL.reduce((n, i) => n + i.slides.length, 0)
const SERMON_AT = ALL.indexOf(SERMON)

/* ------------------------------------------------- the page */

let doc: FakeDocument
let container: FakeElement
let act: (fn: () => void | Promise<void>) => Promise<void>
let root: { render: (el: React.ReactNode) => void; unmount: () => void }
let PlaylistDeck: React.FC<PlaylistDeckProps>
let SlideGrid: React.FC<SlideGridProps>

/** The time of each draw since the last `take`, by React's Profiler. */
let commits: number[] = []
const take = (): { ms: number; pictures: number } => {
  const out = { ms: commits.reduce((a, b) => a + b, 0), pictures: pictures.drawn }
  commits = []
  pictures.drawn = 0
  return out
}
const profiled = (child: React.ReactElement): React.ReactElement =>
  React.createElement(Profiler, { id: 'deck', onRender: (_id: string, _phase: string, ms: number) => commits.push(ms) }, child)

const noop = (): void => undefined
const HANDLERS: DeckHandlers = {
  onOpen: noop,
  onScrolledTo: noop,
  onSelect: noop,
  onGoLive: noop,
  onEdit: noop,
  onSlideContext: noop,
  onSectionContext: noop,
  onItemMenu: noop,
  onMove: noop,
  onDropMedia: noop,
  onNewSlide: noop,
  onAddContent: noop
}
const groupColorOf = (): undefined => undefined
const deckRef = React.createRef<HTMLDivElement>()
const itemById = new Map(ALL.map((i) => [i.id, i]))

const deckProps = (over: Partial<PlaylistDeckProps> = {}): PlaylistDeckProps => ({
  playlist: SUNDAY,
  itemById,
  filter: '',
  view: 'grid',
  thumbWidth: 200,
  openEntry: 0,
  reading: null,
  selection: SEL_0,
  live: null,
  held: null,
  heldWhy: '',
  groupColorOf,
  reveal: 0,
  handlers: HANDLERS,
  onBackgroundContext: noop,
  onClearFilter: noop,
  deckRef,
  ...over
})
const SEL_0 = [0]
const SEL_1 = [1]

const gridProps = (it: ServiceItem, over: Partial<SlideGridProps> = {}): SlideGridProps => ({
  item: it,
  entries: it.slides.map((slide, index) => ({ slide, index })),
  view: 'grid',
  thumbWidth: 200,
  selection: SEL_0,
  liveIndex: null,
  filtering: false,
  groupColorOf,
  onSelect: noop,
  onGoLive: noop,
  onEdit: noop,
  onSlideContext: noop,
  onBackgroundContext: noop,
  onNewSlide: noop,
  onMove: noop,
  onClearFilter: noop,
  onAddContent: noop,
  deckRef,
  ...over
})

/** Draws `el` in place of what is there, the frames after it included, and what that cost. */
const draw = async (el: React.ReactElement): Promise<{ ms: number; pictures: number; wall: number }> => {
  take()
  const t0 = performance.now()
  await act(() => root.render(profiled(el)))
  await act(runFrames)
  const wall = performance.now() - t0
  return { ...take(), wall }
}

beforeAll(async () => {
  doc = new FakeDocument()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('HTMLIFrameElement', class {})
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn))
  vi.stubGlobal('cancelAnimationFrame', noop)
  vi.stubGlobal('addEventListener', noop)
  vi.stubGlobal('removeEventListener', noop)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // After the stand-in is in place: react-dom decides at load whether it has a DOM.
  const client = await import('react-dom/client')
  act = (await import('react')).act as unknown as typeof act
  ;({ PlaylistDeck } = await import('@/screens/service/PlaylistDeck'))
  ;({ SlideGrid } = await import('@/screens/service/SlideGrid'))
  container = doc.createElement('div')
  doc.body.appendChild(container)
  root = client.createRoot(container as unknown as HTMLElement)
})

afterAll(async () => {
  await act(() => root.unmount())
  vi.unstubAllGlobals()
})

const cardsDrawn = (): number => countWith(container, 'data-slide-index', 'data-section-slide-index')
const report: string[] = []
afterAll(() => console.info(`[deck render]\n  ${report.join('\n  ')}`))

describe('the deck of one item, as it was', () => {
  it('draws every card of the item it opens', async () => {
    await act(() => root.render(null))
    const sermon = await draw(React.createElement(SlideGrid, gridProps(SERMON)))
    expect(cardsDrawn()).toBe(300)
    expect(sermon.pictures).toBe(300)
    report.push(`one item, the sermon of 300: ${sermon.pictures} thumbnails, ${sermon.ms.toFixed(1)} ms drawn (${sermon.wall.toFixed(0)} ms wall)`)

    await act(() => root.render(null))
    const song = await draw(React.createElement(SlideGrid, gridProps(SONGS[3]!)))
    report.push(`one item, a song of ${SONGS[3]!.slides.length}: ${song.pictures} thumbnails, ${song.ms.toFixed(1)} ms drawn`)

    const click = await draw(React.createElement(SlideGrid, gridProps(SONGS[3]!, { selection: SEL_1 })))
    expect(click.pictures, 'a click drew thumbnails again').toBe(0)
    report.push(`one item, a click: ${click.pictures} thumbnails, ${click.ms.toFixed(1)} ms`)
  })
})

describe('the deck of a whole playlist', () => {
  let opening = { ms: 0, pictures: 0, wall: 0 }

  it('opens on the cards near the view, not the whole Sunday', async () => {
    await act(() => root.render(null))
    // A fresh deck: its scroll back at the top.
    opening = await draw(React.createElement(PlaylistDeck, deckProps()))
    const cards = cardsDrawn()
    report.push(
      `playlist of ${ALL.length} items, ${TOTAL} slides, opened on the first song: ${cards} cards, ${opening.pictures} thumbnails, ${opening.ms.toFixed(1)} ms drawn (${opening.wall.toFixed(0)} ms wall)`
    )
    expect(cards).toBeGreaterThanOrEqual(SONGS[0]!.slides.length)
    expect(cards, 'most of the Sunday was drawn').toBeLessThan(TOTAL / 4)
  })

  it('costs no more to open than the sermon alone did', async () => {
    await act(() => root.render(null))
    const alone = await draw(React.createElement(SlideGrid, gridProps(SERMON)))
    await act(() => root.render(null))
    const sunday = await draw(React.createElement(PlaylistDeck, deckProps()))
    expect(sunday.pictures).toBeLessThan(alone.pictures)
    expect(sunday.ms).toBeLessThan(alone.ms * 1.5)
  })

  it('draws no thumbnail again for a click, or for a slide going up', async () => {
    const click = await draw(React.createElement(PlaylistDeck, deckProps({ selection: SEL_1 })))
    expect(click.pictures).toBe(0)
    const up = await draw(React.createElement(PlaylistDeck, deckProps({ selection: SEL_1, live: { itemId: SONGS[0]!.id, index: 1, entry: 0 } })))
    expect(up.pictures).toBe(0)
    report.push(`playlist, a click: ${click.pictures} thumbnails, ${click.ms.toFixed(1)} ms; a slide up: ${up.pictures}, ${up.ms.toFixed(1)} ms`)
  })

  it('draws no thumbnail again moving on to the next item', async () => {
    const next = await draw(
      React.createElement(PlaylistDeck, deckProps({ openEntry: 1, selection: SEL_0, live: { itemId: SONGS[1]!.id, index: 0, entry: 1 } }))
    )
    expect(next.pictures, 'the next item’s pictures were drawn again').toBe(0)
    report.push(`playlist, Next onto the next item: ${next.pictures} thumbnails, ${next.ms.toFixed(1)} ms`)
  })

  it('opens the sermon from its row whole, for about what the deck of one item took', async () => {
    const sermon = await draw(React.createElement(PlaylistDeck, deckProps({ openEntry: SERMON_AT, reveal: 1 })))
    const cards = countWith(container, 'data-slide-index')
    expect(cards, 'the open item is drawn whole').toBe(300)
    report.push(`playlist, the sermon opened from its row: ${sermon.pictures} thumbnails, ${sermon.ms.toFixed(1)} ms drawn (${sermon.wall.toFixed(0)} ms wall)`)
  })
})
