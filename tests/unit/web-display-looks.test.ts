/**
 * The browser display paints as the screen it mirrors: in that screen's
 * theme, and verses and notes in that screen's looks.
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
 *  - a verse is drawn in the look's regions, with its numbers, reference and
 *    fill as the look says, and a note look with no note region shows none.
 */
import { describe, expect, it } from 'vitest'
import { lookOf, themedForDisplay, themedSlide } from '../../src/main/services/server/display'
import { displayPage } from '../../src/main/services/server/pages'
import { applyThemeToSlide } from '../../src/renderer/src/lib/theme'
import { defaultLayouts, defaultTextStyle, textSlide } from '../../src/shared/defaults'
import type { DisplayLayout, ProgramContent, Slide, Theme } from '../../src/shared/types'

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

describe('verses and notes in the mirrored screen’s looks', () => {
  const layouts = defaultLayouts()
  const lower = layouts.find((l) => l.id === 'layout-scripture-lower-third') as DisplayLayout
  const verse: ProgramContent = {
    type: 'scripture',
    ref: 'John 3:16',
    translation: 'KJV',
    verses: [{ ref: 'John 3:16', bookIndex: 42, book: 'John', chapter: 3, verse: 16, text: 'words of verse one', translation: 'KJV' }]
  }

  it('draws a verse in the look’s regions, with its reference and translation', () => {
    const html = paint(live(verse), { scriptureLook: lookOf(lower) })
    const [text, ref] = lower.regions
    expect(html).toContain(`left:${text!.rect.x}%;top:${text!.rect.y}%;width:${text!.rect.w}%;height:${text!.rect.h}%`)
    expect(html).toContain(`top:${ref!.rect.y}%`)
    expect(html).toContain('data-max="54"')
    expect(html).toContain('background:rgba(10,12,18,.8)')
    expect(html).toContain('words of verse one')
    expect(words(html)).toContain('John 3:16 (KJV)')
    // No full-screen box, and no fill: this look lets the picture through.
    expect(html).not.toContain('class="script"')
    expect(html).not.toContain('background:#000')
  })

  it('sets a region’s capitals and lines as the screens do, and none for a look that names none', () => {
    const [text, ...rest] = lower.regions
    const styled = lookOf({ ...lower, regions: [{ ...text!, style: { ...text!.style, textTransform: 'uppercase', underline: true, strikethrough: true } }, ...rest] })
    const html = paint(live(verse), { scriptureLook: styled })
    expect(html).toContain('text-transform:uppercase')
    expect(html).toContain('text-decoration:underline line-through')
    const plain = paint(live(verse), { scriptureLook: lookOf(lower) })
    expect(plain).not.toContain('text-transform:')
    expect(plain).not.toContain('text-decoration:')
  })

  it('leaves the translation off when the look does, unless the translation is licensed', () => {
    const plain = lookOf({ ...lower, showTranslationName: false, showVerseNumber: false })
    expect(paint(live(verse), { scriptureLook: plain })).not.toContain('(KJV)')
    expect(paint(live(verse), { scriptureLook: plain })).not.toContain('<sup')
    expect(words(paint(live({ ...verse, licensed: true } as ProgramContent), { scriptureLook: plain }))).toContain('John 3:16 (KJV)')
  })

  it('draws a note in its region, and none in a look that has no note region', () => {
    const notes = layouts.find((l) => l.id === 'layout-notes') as DisplayLayout
    const note: ProgramContent = { type: 'note', note: { id: 'n', type: 'point', text: 'Grace is free' } as never }
    const html = paint(live(note), { notesLook: lookOf(notes) })
    expect(html).toContain('Grace is free')
    expect(html).toContain(`top:${notes.regions[0]!.rect.y}%`)
    expect(paint(live(note), { notesLook: lookOf({ ...notes, regions: [] }) })).toBe('')
  })
})
