/**
 * The browser display paints as the screen it mirrors: in that screen's
 * theme, and verses and notes in the themes its look sets them in.
 *
 * Settings → Outputs → Web display → Mirrors says it follows a screen's
 * theme, and it did not: it painted every slide as designed and every verse
 * in a fixed full-screen box, so a page pointed at the Livestream screen (an
 * OBS browser source) showed full-screen slides and verses where the stream
 * had a lower third. What is pinned here:
 *
 *  - the computer themes the slide exactly as the screens do, and sends it in
 *    the frame's display, naming the slide it is for;
 *  - the page paints that copy for that slide only;
 *  - a verse is set in the screen's scripture theme, in the boxes its look
 *    maps, numbered and named as Settings › Bible & AI says; a note in its
 *    AI notes theme, under its label where the theme has a box for one.
 */
import { describe, expect, it } from 'vitest'
import { themedForDisplay, themedSlide } from '../../src/main/services/server/display'
import { displayPage } from '../../src/main/services/server/pages'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import { defaultTextStyle, textSlide } from '../../src/shared/defaults'
import { builtInScriptureThemes } from '../../src/shared/scripture-themes'
import { verseSlide } from '../../src/shared/verse-slide'
import type { ProgramContent, Slide, Theme } from '../../src/shared/types'

const theme: Theme = {
  id: 'stream',
  name: 'Lower third',
  system: false,
  active: true,
  background: { type: 'solid', value: '#00ff00' },
  textStyle: defaultTextStyle({ fontSize: 60, color: '#123456' }),
  textRect: { x: 100, y: 800, w: 1720, h: 200 },
  layers: [],
  sampleText: 'Words',
  createdAt: 0,
  updatedAt: 0
}

const slide: Slide = { ...textSlide('line one of song A'), id: 's1' }
const up: ProgramContent = { type: 'slide', itemId: 'song', slideIndex: 0, slide }

/** An element that takes what the page writes into it and answers every query with nothing. */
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

/**
 * The display page's own script, run against a stand-in browser: hands back
 * what it paints for a program frame. The scene it fades in is the one it
 * wrote last.
 */
const paint = (state: Record<string, unknown>, display: Record<string, unknown>): string => {
  const html = displayPage({ version: 'test', display })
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
  new Function('window', 'document', 'location', 'WebSocket', 'navigator', script)(
    win,
    doc,
    { protocol: 'http:', host: 'test' },
    FakeSocket,
    {}
  )
  socket.onmessage?.({ data: JSON.stringify({ ch: 'program', data: { state, display } }) })
  const scenes = [nodes.get('s0')!, nodes.get('s1')!]
  return String(scenes.find((s) => s.innerHTML !== '')?.innerHTML ?? '')
}

/** What the page says, its markup aside. */
const words = (html: string): string => html.replace(/<[^>]+>/g, '')

const live = (content: ProgramContent): Record<string, unknown> => ({ live: true, blackout: false, content, transition: { kind: 'none', duration: 0 } })

describe('the slide in the mirrored screen’s theme', () => {
  it('is themed exactly as the screens theme it', () => {
    expect(themedSlide(slide, theme)).toEqual(applyThemeToSlide(slide, theme))
    expect(themedSlide(slide, null)).toBe(slide)
  })

  it('travels with the slide it is for, and only for a slide on a themed screen', () => {
    expect(themedForDisplay(up, theme)).toEqual({ slide: applyThemeToSlide(slide, theme), slideFor: 'song:s1' })
    expect(themedForDisplay(up, undefined)).toBeNull()
    expect(themedForDisplay({ type: 'message', text: 'hi' }, theme)).toBeNull()
  })

  it('is what the page paints, and never over another slide', () => {
    const themed = themedForDisplay(up, theme)!
    const html = paint(live(up), { ...themed })
    expect(html).toContain('#00ff00')
    expect(html).toContain('#123456')
    // A copy for another slide is not this one's.
    const other = paint(live(up), { ...themed, slideFor: 'song:s2' })
    expect(other).not.toContain('#00ff00')
    expect(other).toContain('line one of song A')
  })
})

describe('verses and notes in the mirrored screen’s themes', () => {
  const shipped = builtInScriptureThemes(0)
  const lower = shipped.find((t) => t.id === 'layout-scripture-lower-third')!
  const notes = shipped.find((t) => t.id === 'layout-notes')!
  const verse: ProgramContent = {
    type: 'scripture',
    ref: 'John 3:16',
    translation: 'KJV',
    verses: [{ ref: 'John 3:16', bookIndex: 42, book: 'John', chapter: 3, verse: 16, text: 'words of verse one', translation: 'KJV' }]
  }
  const texts = (slide: Slide): string[] => slide.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : []))

  it('sets a verse in the screen’s scripture theme exactly as the screens do, with its reference and translation', () => {
    const themed = themedForDisplay(verse, undefined, { scripture: { theme: lower } })!
    expect(themed.slideFor).toBe('scripture:John 3:16|KJV')
    expect(themed.slide).toEqual(applyThemeToSlide(verseSlide(verse as never, lower), lower))
    const html = paint(live(verse), { ...themed })
    expect(words(html)).toContain('words of verse one')
    expect(words(html)).toContain('John 3:16 (KJV)')
    // The theme's bar, not a full-screen box: this theme lets the picture through.
    expect(html).toContain('rgba(10,12,18,.8)')
    expect(html).not.toContain('class="script"')
  })

  it('puts the verse in the box the look maps it to, reads it as Settings › Bible & AI says, and names a licensed translation', () => {
    const boxes = { verse: 'main', reference: null }
    const format = { numbers: 'hidden', translation: false } as const
    const plain = themedForDisplay(verse, undefined, { scripture: { theme: lower, boxes, format } })!
    expect(texts(plain.slide)).toEqual(['words of verse one'])
    const licensed = themedForDisplay({ ...verse, licensed: true } as ProgramContent, undefined, { scripture: { theme: lower, boxes, format } })!
    expect(texts(licensed.slide)).toEqual(['words of verse one (KJV)'])
    // A copy for another verse is not this one's: the page paints that one as it is, not in the theme's bar.
    const other: ProgramContent = { ...verse, ref: 'John 3:17' } as ProgramContent
    expect(paint(live(verse), { ...plain })).toContain('rgba(10,12,18,.8)')
    expect(paint(live(other), { ...plain })).not.toContain('rgba(10,12,18,.8)')
  })

  it('sets a note in the screen’s AI notes theme, under its label only where the theme has a box for one', () => {
    const note: ProgramContent = { type: 'note', note: { id: 'n', type: 'point', text: 'Grace is free' } as never }
    const themed = themedForDisplay(note, undefined, { notes: { theme: notes } })!
    expect(themed.slideFor).toBe('note:n')
    expect(words(paint(live(note), { ...themed }))).toContain('Grace is free')
    expect(texts(themed.slide)).toEqual(['Grace is free'])
    const titled: Theme = {
      ...notes,
      textSlots: [{ id: 'kind', name: 'Title', style: defaultTextStyle({ fontSize: 30 }), rect: { x: 100, y: 600, w: 800, h: 60 }, sampleText: 'Key point' }]
    }
    expect(texts(themedForDisplay(note, undefined, { notes: { theme: titled } })!.slide)).toEqual(['Key point', 'Grace is free'])
    expect(texts(themedForDisplay(note, undefined, { notes: { theme: titled, boxes: { label: null } } })!.slide)).toEqual(['Grace is free'])
  })
})
