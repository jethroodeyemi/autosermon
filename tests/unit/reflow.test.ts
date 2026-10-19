/**
 * The reflow editor's rules: the pure parts (overlays/reflow/reflow.ts).
 *
 * A slide's words go into its main text box and keep its style; a slide
 * without one takes a copy of the nearest slide's box once it has words; a
 * break splits a slide in two at the caret with the same look, and Backspace
 * at the start joins it back; the song's order keeps up with both; each is
 * one undo step that gives back exactly what was there.
 */
import { describe, expect, it } from 'vitest'
import type { Layer, Slide, TextLayer } from '../../src/shared/types'
import { defaultTextStyle } from '../../src/shared/defaults'
import {
  boxModel,
  breakAt,
  groupsIn,
  joinKeepsOrder,
  joinUp,
  mainBox,
  orderAfterJoin,
  orderAfterSplit,
  plain,
  setGroup,
  setWords,
  splitAt,
  startsRun,
  wordsOf,
  type Flow
} from '../../src/renderer/src/overlays/reflow/reflow'
import { breaksAround } from '../../src/renderer/src/overlays/reflow/caret'
import { committed, freshHistory, undone, type EditorDoc } from '../../src/renderer/src/overlays/editor/drafts'

let n = 0
const ids = (): string => `made-${++n}`

const box = (id: string, text: string, over: Partial<TextLayer> = {}): TextLayer => ({
  id,
  kind: 'text',
  name: 'Text',
  rect: { x: 100, y: 200, w: 1700, h: 600 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  text,
  style: defaultTextStyle({ fontSize: 90, color: '#ffeeaa' }),
  highlights: [],
  linkedKey: null,
  ...over
})

const shape = (id: string): Layer => ({
  id,
  kind: 'shape',
  name: 'Bar',
  rect: { x: 0, y: 900, w: 1920, h: 80 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  shape: 'rectangle',
  fill: '#123456',
  stroke: null,
  radius: 0
})

const slide = (id: string, layers: Layer[], over: Partial<Slide> = {}): Slide => ({
  id,
  kind: 'text',
  background: { type: 'solid', value: '#203040' },
  layers,
  transition: { kind: 'fade', duration: 300 },
  ...over
})

const doc = (slides: Slide[], arrangement?: string[] | null): Flow =>
  arrangement === undefined ? { slides } : { slides, arrangement }

describe('a slide’s words', () => {
  it('are its first text box’s, with Windows line breaks read as plain ones', () => {
    const s = slide('s', [shape('bar'), box('w', 'zorp line\r\nblick line'), box('w2', 'second box')])
    expect(mainBox(s)?.id).toBe('w')
    expect(wordsOf(s)).toBe('zorp line\nblick line')
    expect(plain('a\rb\r\nc')).toBe('a\nb\nc')
    expect(wordsOf(slide('m', [shape('bar')]))).toBe('')
  })

  it('go into that box and keep its style; the rest of the slide is left as it was', () => {
    const d = doc([slide('a', [shape('bar'), box('w', 'old wibble')])])
    const next = setWords(d, 0, 'new wibble\nsecond wobble', ids)
    const words = mainBox(next.slides[0])!
    expect(words.text).toBe('new wibble\nsecond wobble')
    expect(words.style).toBe(d.slides[0].layers[1] && (d.slides[0].layers[1] as TextLayer).style)
    expect(words.id).toBe('w')
    expect(next.slides[0].layers[0]).toBe(d.slides[0].layers[0])
    // The same words again are no change at all.
    expect(setWords(next, 0, 'new wibble\nsecond wobble', ids)).toBe(next)
  })

  it('a slide without a box stays as it is until it has words, then takes the nearest slide’s box', () => {
    const styled = box('w', 'before words', { highlights: ['before'], linkedKey: 'main', scroll: null })
    const d = doc([slide('a', [styled]), slide('pic', [shape('bar')]), slide('c', [box('w3', 'after words')])])
    expect(setWords(d, 1, '', ids)).toBe(d)

    const next = setWords(d, 1, 'fresh glorp', ids)
    const made = mainBox(next.slides[1])!
    expect(made.text).toBe('fresh glorp')
    // Its place and style, not its words, highlights or link.
    expect(made.rect).toEqual(styled.rect)
    expect(made.style).toEqual(styled.style)
    expect(made.highlights).toEqual([])
    expect(made.linkedKey).toBeNull()
    expect(made.id).not.toBe('w')
    expect('scroll' in made).toBe(false)
    // On top of what the slide already had.
    expect(next.slides[1].layers.map((l) => l.kind)).toEqual(['shape', 'text'])
  })

  it('takes the next slide’s box when none comes before, and the app’s own when the item has none', () => {
    const later = box('w', 'later words', { name: 'Lyrics' })
    expect(boxModel([slide('a', [shape('x')]), slide('b', [later])], 0)).toBe(later)
    const own = boxModel([slide('a', [shape('x')])], 0)
    expect(own.kind).toBe('text')
    expect(own.name).toBe('Text')
  })

  it('in a box linked across the deck reach every slide that shows it, as the slide editor’s do', () => {
    const d = doc([
      slide('a', [box('w1', 'shared title', { linkedKey: 'main' })]),
      slide('b', [box('w2', 'shared title', { linkedKey: 'main' })]),
      slide('c', [box('w3', 'own words')])
    ])
    const next = setWords(d, 0, 'renamed title', ids)
    expect(next.slides.map(wordsOf)).toEqual(['renamed title', 'renamed title', 'own words'])
    expect(next.slides[2]).toBe(d.slides[2])
  })
})

describe('a slide break', () => {
  it('drops the line break beside the caret, so neither part starts or ends on an empty line', () => {
    expect(breakAt('one\ntwo', 3)).toEqual(['one', 'two'])
    expect(breakAt('one\ntwo', 4)).toEqual(['one', 'two'])
    expect(breakAt('one\n\ntwo', 4)).toEqual(['one', 'two'])
    expect(breakAt('one two', 3)).toEqual(['one', ' two'])
    expect(breakAt('words', 0)).toEqual(['', 'words'])
    expect(breakAt('words', 99)).toEqual(['words', ''])
  })

  it('makes two slides of one: the same background, layers and look, the words after the caret in the second', () => {
    const theme: Layer = { ...shape('theme-layer:t1:logo'), name: 'Logo' }
    const s = slide('a', [shape('bar'), box('w', 'first flib\nsecond flob'), theme], {
      group: 'Verse 1',
      title: 'Opening',
      notes: 'Say it slowly',
      actions: [{ id: 'act', kind: 'clear', target: 'props' }]
    })
    const d = doc([slide('before', [box('b', 'x')]), s, slide('after', [box('c', 'y')])])
    const next = splitAt(d, 1, 'first flib'.length, ids)
    expect(next.slides.map(wordsOf)).toEqual(['x', 'first flib', 'second flob', 'y'])
    const [first, second] = [next.slides[1], next.slides[2]]
    expect(first.id).toBe('a')
    expect(second.id).not.toBe('a')
    expect(second.background).toEqual(s.background)
    expect(second.transition).toEqual(s.transition)
    expect(second.group).toBe('Verse 1')
    expect(second.layers.map((l) => l.kind)).toEqual(['shape', 'text', 'shape'])
    expect((second.layers[1] as TextLayer).style).toEqual((s.layers[1] as TextLayer).style)
    // Fresh ids, but a theme's stamped layer keeps its own so the next theme still finds it.
    expect(second.layers[0].id).not.toBe('bar')
    expect(second.layers[1].id).not.toBe('w')
    expect(second.layers[2].id).toBe('theme-layer:t1:logo')
    // The cue stays one cue: its label, notes and actions stay with the first part.
    expect(first).toMatchObject({ title: 'Opening', notes: 'Say it slowly', actions: [{ id: 'act' }] })
    expect(second.title).toBeUndefined()
    expect(second.notes).toBeUndefined()
    expect(second.actions).toBeUndefined()
  })

  it('takes the words as the field holds them, a selection taken out', () => {
    const d = doc([slide('a', [box('w', 'keep CUT rest')])])
    const next = splitAt(d, 0, 5, ids, 'keep rest')
    expect(next.slides.map(wordsOf)).toEqual(['keep ', 'rest'])
  })

  it('on a slide without words makes another like it, still without', () => {
    const d = doc([slide('pic', [shape('bar')])])
    const next = splitAt(d, 0, 0, ids)
    expect(next.slides).toHaveLength(2)
    expect(next.slides.every((sl) => mainBox(sl) === null)).toBe(true)
  })

  it('plays the second part right after the first wherever the song plays it', () => {
    const d = doc([slide('a', [box('w', 'one\ntwo')]), slide('b', [box('v', 'chorus')])], ['a', 'b', 'a', 'b'])
    const next = splitAt(d, 0, 3, ids)
    const made = next.slides[1].id
    expect(next.arrangement).toEqual(['a', made, 'b', 'a', made, 'b'])
    // No order is still no order, and an item without the field is left without it.
    expect(splitAt(doc(d.slides, null), 0, 3, ids).arrangement).toBeNull()
    expect('arrangement' in splitAt(doc(d.slides), 0, 3, ids)).toBe(false)
    expect(orderAfterSplit(undefined, 'a', 'z')).toBeUndefined()
  })

  it('leaves the document alone for a slide that is not there', () => {
    const d = doc([slide('a', [box('w', 'only')])])
    expect(splitAt(d, 3, 0, ids)).toBe(d)
  })
})

describe('Backspace at the start of a slide', () => {
  it('joins it onto the slide before, on a line of its own, with the caret where they meet', () => {
    const d = doc([slide('a', [box('w', 'top words')]), slide('b', [box('v', 'lower words')]), slide('c', [box('u', 'z')])])
    const joined = joinUp(d, 1, ids)!
    expect(joined.doc.slides.map(wordsOf)).toEqual(['top words\nlower words', 'z'])
    expect(joined.doc.slides[0].id).toBe('a')
    expect(joined.caret).toBe('top words'.length + 1)
  })

  it('with words on one side only, is those words and no empty line', () => {
    const empty = doc([slide('a', [box('w', '')]), slide('b', [box('v', 'only below')])])
    expect(joinUp(empty, 1, ids)).toMatchObject({ caret: 0 })
    expect(wordsOf(joinUp(empty, 1, ids)!.doc.slides[0])).toBe('only below')
    const below = doc([slide('a', [box('w', 'only above')]), slide('b', [box('v', '')])])
    expect(joinUp(below, 1, ids)).toMatchObject({ caret: 'only above'.length })
    expect(wordsOf(joinUp(below, 1, ids)!.doc.slides[0])).toBe('only above')
  })

  it('onto a slide without a box gives it this slide’s box, and keeps what the slide did', () => {
    const lower = box('v', 'moved words', { name: 'Lyrics' })
    const d = doc([
      slide('pic', [shape('bar')], { actions: [{ id: 'a1', kind: 'clear', target: 'media' }], notes: 'first note' }),
      slide('b', [lower], { actions: [{ id: 'a2', kind: 'clear', target: 'props' }], notes: 'second note' })
    ])
    const joined = joinUp(d, 1, ids)!.doc.slides[0]
    expect(mainBox(joined)).toMatchObject({ name: 'Lyrics', text: 'moved words', rect: lower.rect })
    expect(joined.background).toEqual(d.slides[0].background)
    expect(joined.actions?.map((a) => a.id)).toEqual(['a1', 'a2'])
    expect(joined.notes).toBe('first note\n\nsecond note')
  })

  it('does nothing on the first slide', () => {
    expect(joinUp(doc([slide('a', [box('w', 'x')])]), 0, ids)).toBeNull()
  })

  it('keeps the song’s order playing the same words', () => {
    // Played only right after the slide it joins: it goes, its words playing there as part of that slide.
    expect(joinKeepsOrder(['a', 'b', 'c', 'a', 'b'], 'a', 'b')).toBe(true)
    expect(orderAfterJoin(['a', 'b', 'c', 'a', 'b'], 'b')).toEqual(['a', 'c', 'a'])
    // Never played, or no order at all: nothing to keep.
    expect(joinKeepsOrder(['a', 'c'], 'a', 'b')).toBe(true)
    expect(joinKeepsOrder(null, 'a', 'b')).toBe(true)
    expect(joinKeepsOrder(undefined, 'a', 'b')).toBe(true)
    expect(orderAfterJoin(null, 'b')).toBeNull()
    const d = doc([slide('a', [box('w', 'x')]), slide('b', [box('v', 'y')]), slide('c', [box('u', 'z')])], ['c', 'a', 'b', 'c'])
    expect(joinUp(d, 1, ids)!.doc.arrangement).toEqual(['c', 'a', 'c'])
  })

  it('is refused where the song also plays the slide somewhere else, which would change the words it plays', () => {
    // A chorus sung after verse 1b and again after verse 2: joined into 1b, the second chorus would show verse 1b's lines.
    const order = ['v1a', 'v1b', 'c', 'v2', 'c']
    expect(joinKeepsOrder(order, 'v1b', 'c')).toBe(false)
    // First in the order, with nothing before it, and twice in a row: elsewhere too.
    expect(joinKeepsOrder(['b', 'a', 'b'], 'a', 'b')).toBe(false)
    expect(joinKeepsOrder(['a', 'b', 'b'], 'a', 'b')).toBe(false)
    const d = doc(
      [slide('v1a', [box('w1', 'one')]), slide('v1b', [box('w2', 'two')]), slide('c', [box('w3', 'three')]), slide('v2', [box('w4', 'four')])],
      order
    )
    expect(joinUp(d, 2, ids)).toBeNull()
    // The verse halves still join: 1b only ever plays after 1a.
    expect(joinUp(d, 1, ids)!.doc.arrangement).toEqual(['v1a', 'c', 'v2', 'c'])
  })

  it('undoes a break, and a break undoes it', () => {
    const d = doc([slide('a', [box('w', 'alpha line\nbeta line')]), slide('b', [box('v', 'gamma')])], ['a', 'b'])
    const split = splitAt(d, 0, 'alpha line'.length, ids)
    const back = joinUp(split, 1, ids)!.doc
    expect(back.slides.map(wordsOf)).toEqual(d.slides.map(wordsOf))
    expect(back.arrangement).toEqual(['a', 'b'])
  })
})

describe('↑ and ↓ across slides', () => {
  it('count only the line breaks on each side of the caret, none before the very start', () => {
    // What a break at the end of a line leaves when a blank line followed it: words starting with a line break.
    expect(breaksAround('\ntwo', 0)).toEqual({ before: false, after: true })
    expect(breaksAround('\ntwo', 1)).toEqual({ before: true, after: false })
    expect(breaksAround('one\ntwo', 0)).toEqual({ before: false, after: true })
    expect(breaksAround('one\ntwo', 3)).toEqual({ before: false, after: true })
    expect(breaksAround('one\ntwo', 4)).toEqual({ before: true, after: false })
    expect(breaksAround('one\ntwo\nthree', 5)).toEqual({ before: true, after: true })
    expect(breaksAround('', 0)).toEqual({ before: false, after: false })
  })
})

describe('groups', () => {
  it('are set, cleared, and left alone when already so', () => {
    const d = doc([slide('a', [box('w', 'x')], { group: 'Chorus' }), slide('b', [box('v', 'y')])])
    expect(setGroup(d, 1, 'Bridge').slides[1].group).toBe('Bridge')
    const cleared = setGroup(d, 0, null).slides[0]
    expect('group' in cleared).toBe(false)
    expect(setGroup(d, 0, ' ').slides[0].group).toBeUndefined()
    expect(setGroup(d, 0, 'Chorus')).toBe(d)
    expect(setGroup(d, 1, null)).toBe(d)
  })

  it('are listed once each in the order they first come, and named down the side where a run starts', () => {
    const slides = [
      slide('a', [], { group: 'Verse 1' }),
      slide('b', [], { group: 'Verse 1' }),
      slide('c', [], { group: 'Chorus' }),
      slide('d', []),
      slide('e', [], { group: 'Verse 1' })
    ]
    expect(groupsIn(slides)).toEqual(['Verse 1', 'Chorus'])
    expect(slides.map((_, i) => startsRun(slides, i))).toEqual([true, false, true, false, true])
  })
})

describe('undo', () => {
  const editorDoc = (slides: Slide[], arrangement: string[] | null): EditorDoc => ({
    slides,
    name: 'Fixture',
    artist: '',
    copyright: '',
    ccli: '',
    arrangement
  })

  it('takes a break, a join or a group back in one step, to the very document it was', () => {
    const start = editorDoc([slide('a', [box('w', 'one\ntwo')]), slide('b', [box('v', 'three')], { group: 'Tag' })], ['a', 'b'])
    let h = freshHistory(start)
    h = committed(h, splitAt(h.present, 0, 3, ids), false)
    expect(h.present.slides).toHaveLength(3)
    expect(h.present.arrangement).toHaveLength(3)
    h = undone(h)
    expect(h.present).toBe(start)

    h = committed(h, joinUp(h.present, 1, ids)!.doc, false)
    expect(h.present.slides).toHaveLength(1)
    h = undone(h)
    expect(h.present).toBe(start)

    h = committed(h, setGroup(h.present, 0, 'Intro'), false)
    h = undone(h)
    expect(h.present).toBe(start)
  })

  it('takes a burst of typing on one slide back in one step', () => {
    const start = editorDoc([slide('a', [box('w', '')])], null)
    let h = freshHistory(start)
    for (const text of ['b', 'bl', 'bli', 'blip']) h = committed(h, setWords(h.present, 0, text, ids), h.past.length > 0)
    expect(wordsOf(h.present.slides[0])).toBe('blip')
    expect(h.past).toHaveLength(1)
    expect(undone(h).present).toBe(start)
  })
})
