/**
 * Stage screens: the slide that comes next, and the words a stage layout shows.
 *
 * A stage screen faces the platform and shows the slide now and the one
 * coming. Which slide comes next has to follow the item's playback order — its
 * arrangement when it has one — and the words have to be the words the
 * congregation is reading, whatever kind of thing is up.
 */
import { describe, expect, it } from 'vitest'
import { defaultStageLayouts, defaultTextStyle } from '@shared/defaults'
import {
  audienceOutputOf,
  contentGroup,
  contentItemName,
  contentNotes,
  contentWords,
  newStageObject,
  nextSlideOf,
  outputObjectView,
  pictureOutputOf,
  slideBeside,
  slidePosition,
  slideWords,
  stageLayoutFor
} from '@shared/stage'
import { coerceStageLayout } from '../../src/main/services/formats'
import type { Layer, Output, ProgramContent, ServiceItem, Slide } from '@shared/types'

const text = (id: string, words: string, over: Partial<Layer> = {}): Layer =>
  ({
    id,
    kind: 'text',
    name: id,
    rect: { x: 0, y: 0, w: 100, h: 100 },
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    text: words,
    style: defaultTextStyle(),
    highlights: [],
    linkedKey: null,
    ...over
  }) as Layer

const slide = (id: string, words = id, over: Partial<Slide> = {}): Slide => ({
  id,
  kind: 'text',
  background: { type: 'none', value: '' },
  layers: [text(`${id}-t`, words)],
  transition: { kind: 'none', duration: 0 },
  ...over
})

const item = (slides: Slide[], arrangement: string[] | null = null): ServiceItem => ({
  id: 'song',
  name: 'Amazing Grace',
  kind: 'song',
  color: '#fff',
  themeId: null,
  arrangement,
  folderId: null,
  tags: [],
  slides,
  createdAt: 0,
  updatedAt: 0
})

const up = (s: Slide, slideIndex: number, itemId = 'song'): ProgramContent => ({
  type: 'slide',
  itemId,
  slideIndex,
  slide: s
})

describe('the next slide', () => {
  const [a, b, c] = [slide('a'), slide('b'), slide('c')]
  const song = item([a, b, c])

  it('is the one after, in the item’s own order', () => {
    expect(nextSlideOf(song, up(a, 0))).toEqual({ type: 'slide', itemId: 'song', slideIndex: 1, slide: b })
    expect(nextSlideOf(song, up(b, 1))?.slide.id).toBe('c')
  })

  it('is nothing at the end of the item', () => {
    expect(nextSlideOf(song, up(c, 2))).toBeNull()
  })

  it('follows the arrangement, telling one repeat of a slide from another by where it is', () => {
    // Verse, chorus, verse, end: the chorus comes back between the verses.
    const arranged = item([a, b, c], ['a', 'b', 'a', 'c'])
    // Shown from the arrangement (the remote numbers slides that way).
    expect(nextSlideOf(arranged, up(a, 0))?.slide.id).toBe('b')
    expect(nextSlideOf(arranged, up(a, 2))).toMatchObject({ slideIndex: 3, slide: { id: 'c' } })
    expect(nextSlideOf(arranged, up(c, 3))).toBeNull()
    // Shown by the item's own numbering (the desk): found by its id.
    expect(nextSlideOf(arranged, up(c, 2))).toBeNull()
    expect(nextSlideOf(arranged, up(b, 1))?.slide.id).toBe('a')
  })

  it('ignores an arrangement that names none of the slides', () => {
    const stale = item([a, b, c], ['gone', 'also-gone'])
    expect(nextSlideOf(stale, up(a, 0))?.slide.id).toBe('b')
  })

  it('steps back as well as forward, by the slide’s id, for the phone remote’s Previous', () => {
    // Order played: c, a, b. The desk numbers a as 0 (its place in the item); the remote as 1.
    const arranged = item([a, b, c], ['c', 'a', 'b'])
    expect(slidePosition(arranged, up(a, 0))).toBe(1)
    expect(slidePosition(arranged, up(a, 1))).toBe(1)
    expect(slideBeside(arranged, up(a, 0), 1)).toMatchObject({ slideIndex: 2, slide: { id: 'b' } })
    expect(slideBeside(arranged, up(a, 0), -1)).toMatchObject({ slideIndex: 0, slide: { id: 'c' } })
    expect(slideBeside(arranged, up(c, 2), -1), 'c is first in the order played').toBeNull()
    expect(slideBeside(arranged, up(b, 1), 1), 'b is last in the order played').toBeNull()
    expect(slidePosition(arranged, up(slide('gone'), 0))).toBe(-1)
    expect(slidePosition(song, up(b, 1))).toBe(1)
  })

  it('is nothing for what is not a slide of this item', () => {
    expect(nextSlideOf(song, null)).toBeNull()
    expect(nextSlideOf(null, up(a, 0))).toBeNull()
    expect(nextSlideOf(song, up(a, 0, 'another-item'))).toBeNull()
    expect(nextSlideOf(song, up(slide('not-in-it'), 0))).toBeNull()
    expect(nextSlideOf(song, { type: 'scripture', ref: 'John 3:16', translation: 'KJV', verses: [] })).toBeNull()
    expect(nextSlideOf(song, { type: 'message', text: 'Hello' })).toBeNull()
  })
})

describe('the words on a stage screen', () => {
  it('reads every visible text box of a slide, in order', () => {
    const s = slide('s', 'Amazing grace\r\nhow sweet the sound', {
      layers: [
        text('one', '  Amazing grace\r\nhow sweet the sound  '),
        text('hidden', 'not this', { visible: false }),
        { ...text('shape', ''), kind: 'shape' } as Layer,
        text('empty', '   '),
        text('two', 'That saved a wretch like me')
      ]
    })
    expect(slideWords(s)).toBe('Amazing grace\nhow sweet the sound\nThat saved a wretch like me')
    expect(slideWords(null)).toBe('')
  })

  it('reads a passage as its verses with the reference beneath', () => {
    const verse: ProgramContent = {
      type: 'scripture',
      ref: 'John 3:16-17',
      translation: 'KJV',
      verses: [
        { book: 'John', chapter: 3, verse: 16, ref: 'John 3:16', text: 'For God so loved the world,' },
        { book: 'John', chapter: 3, verse: 17, ref: 'John 3:17', text: 'For God sent not his Son' }
      ] as never
    }
    expect(contentWords(verse)).toBe('For God so loved the world, For God sent not his Son\nJohn 3:16-17 (KJV)')
  })

  it('reads a note and a message as they are, and nothing as nothing', () => {
    expect(contentWords({ type: 'note', note: { id: 'n', type: 'point', text: ' Pray first ' } as never })).toBe(
      'Pray first'
    )
    expect(contentWords({ type: 'message', text: 'Doors open' })).toBe('Doors open')
    expect(contentWords(null)).toBe('')
  })

  it('takes the notes, the group and the item name from a slide only', () => {
    const s = up(slide('s', 'words', { notes: ' Key change ', group: 'Chorus' }), 0)
    expect(contentNotes(s)).toBe('Key change')
    expect(contentGroup(s)).toBe('Chorus')
    expect(contentItemName(s, (id) => (id === 'song' ? 'Amazing Grace' : undefined))).toBe('Amazing Grace')
    const message: ProgramContent = { type: 'message', text: 'x' }
    expect(contentNotes(message)).toBe('')
    expect(contentGroup(message)).toBe('')
    expect(contentItemName(message, () => 'no')).toBe('')
  })
})

describe('which layout and which picture', () => {
  const layouts = defaultStageLayouts()
  const output = (over: Partial<Output>): Output => ({
    id: 'o',
    name: 'O',
    displayId: null,
    windowed: true,
    enabled: true,
    scriptureLayoutId: null,
    notesLayoutId: null,
    themeId: null,
    blackout: false,
    showTimer: false,
    layers: { media: true, slides: true, props: true, messages: true },
    ...over
  })

  it('paints a stage screen with its own layout, else the first', () => {
    expect(stageLayoutFor(layouts, output({ stageLayoutId: 'stage-countdown' }))?.id).toBe('stage-countdown')
    expect(stageLayoutFor(layouts, output({ stageLayoutId: 'deleted' }))?.id).toBe(layouts[0]!.id)
    expect(stageLayoutFor(layouts, output({}))?.id).toBe(layouts[0]!.id)
    expect(stageLayoutFor([], output({}))).toBeNull()
  })

  it('takes the picture of the slide from the first audience screen that is on', () => {
    const stage = output({ id: 'stage', role: 'stage' })
    const off = output({ id: 'off', enabled: false })
    const on = output({ id: 'on' })
    expect(audienceOutputOf([stage, off, on])?.id).toBe('on')
    expect(audienceOutputOf([stage, off])?.id).toBe('off')
    expect(audienceOutputOf([stage])).toBeNull()
  })

  it('takes it from the audience screen a Current or Next slide names, and the first that is on otherwise', () => {
    const stage = output({ id: 'stage', role: 'stage' })
    const room = output({ id: 'room' })
    const stream = output({ id: 'stream', enabled: false })
    const outputs = [stage, room, stream]
    // Named: that screen's theme and look, even switched off.
    expect(pictureOutputOf(outputs, 'stream')?.id).toBe('stream')
    // Not named, gone, or a stage screen: as it always was.
    expect(pictureOutputOf(outputs, undefined)?.id).toBe('room')
    expect(pictureOutputOf(outputs, null)?.id).toBe('room')
    expect(pictureOutputOf(outputs, 'removed')?.id).toBe('room')
    expect(pictureOutputOf(outputs, 'stage')?.id).toBe('room')
  })

  it('keeps the screen a Current or Next slide names through the reader, and on no other kind but Output', () => {
    const read = coerceStageLayout({
      id: 'mine',
      name: 'Mine',
      background: '#000000',
      objects: [
        { id: 'c', kind: 'current-slide', rect: { x: 0, y: 0, w: 960, h: 540 }, outputId: 'stream' },
        { id: 'n', kind: 'next-slide', rect: { x: 960, y: 0, w: 960, h: 540 }, outputId: 'stream' },
        { id: 'd', kind: 'current-slide', rect: { x: 0, y: 540, w: 960, h: 540 }, outputId: null },
        { id: 'w', kind: 'current-text', rect: { x: 960, y: 540, w: 960, h: 540 }, outputId: 'stream' }
      ]
    })!
    expect(read.objects.map((o) => o.outputId)).toEqual(['stream', 'stream', undefined, undefined])
    expect(coerceStageLayout(JSON.parse(JSON.stringify(read)))).toEqual(read)
  })

  it('ships four layouts with fixed ids, each one coming back whole through the reader', () => {
    expect(layouts.map((l) => l.name)).toEqual(['Current & next', 'Pictures', 'Words only', 'Countdown'])
    expect(layouts.every((l) => l.system)).toBe(true)
    for (const l of layouts) expect(coerceStageLayout(JSON.parse(JSON.stringify(l)))).toEqual(l)
  })

  it('reads a damaged layout into shape, dropping objects it cannot paint', () => {
    const read = coerceStageLayout({
      id: 'mine',
      name: '  ',
      background: 7,
      system: 'yes',
      objects: [
        { id: 'ok', kind: 'clock', rect: { x: 1900, y: -50, w: 400, h: 3 }, style: { color: '#f00' } },
        { id: 'bad', kind: 'hologram', rect: { x: 0, y: 0, w: 10, h: 10 } },
        'nonsense',
        { kind: 'text', text: 42 }
      ]
    })
    expect(read).not.toBeNull()
    expect(read!.name).toBe('Untitled layout')
    expect(read!.background).toBe('#000000')
    expect(read!.system).toBeUndefined()
    expect(read!.objects.map((o) => o.kind)).toEqual(['clock', 'text'])
    // Kept on the canvas and big enough to grab.
    expect(read!.objects[0]!.rect).toEqual({ x: 1520, y: 0, w: 400, h: 8 })
    expect(read!.objects[0]!.style.color).toBe('#f00')
    expect(read!.objects[1]!.text).toBeUndefined()
    expect(read!.objects[1]!.visible).toBe(true)
    expect(coerceStageLayout('nope')).toBeNull()
  })
})

describe('an Output object: a multiview the operator lays out', () => {
  const screen = (id: string, over: Partial<Output> = {}): Output => ({
    id,
    name: id,
    displayId: null,
    windowed: true,
    enabled: true,
    scriptureLayoutId: null,
    notesLayoutId: null,
    themeId: null,
    blackout: false,
    showTimer: false,
    layers: { media: true, slides: true, props: true, messages: true },
    ...over
  })
  const outputs = [screen('main'), screen('stage', { role: 'stage' }), screen('multiview', { role: 'stage' })]

  it('starts with no output picked', () => {
    const obj = newStageObject('output')
    expect(obj.kind).toBe('output')
    expect(obj.outputId).toBeNull()
    expect(obj.caption).toBeUndefined()
  })

  it('paints an audience screen as an audience screen and a stage screen as a stage screen', () => {
    expect(outputObjectView('main', outputs, { host: 'multiview', depth: 0 })).toMatchObject({
      show: 'audience',
      output: { id: 'main' }
    })
    expect(outputObjectView('stage', outputs, { host: 'multiview', depth: 0 })).toMatchObject({
      show: 'stage',
      output: { id: 'stage' }
    })
    // Painted with no screen behind it, an editor or a thumbnail: the same.
    expect(outputObjectView('stage', outputs).show).toBe('stage')
  })

  it('never paints the screen it is on, and nests one level only', () => {
    expect(outputObjectView('multiview', outputs, { host: 'multiview', depth: 0 })).toMatchObject({
      show: 'self',
      output: { id: 'multiview' }
    })
    // Inside a stage screen that is itself shown by an Output object: named, not painted again.
    expect(outputObjectView('main', outputs, { host: 'stage', depth: 1 })).toMatchObject({
      show: 'nested',
      output: { id: 'main' }
    })
    expect(outputObjectView('multiview', outputs, { host: 'stage', depth: 1 }).show).toBe('nested')
  })

  it('says when there is nothing to show, or the screen is gone', () => {
    expect(outputObjectView(null, outputs)).toEqual({ show: 'unset' })
    expect(outputObjectView('', outputs)).toEqual({ show: 'unset' })
    expect(outputObjectView('removed', outputs)).toEqual({ show: 'missing' })
  })

  it('is read back with its screen and its name tag, and junk is no screen', () => {
    const read = coerceStageLayout({
      id: 'mv',
      name: 'Multiview',
      background: '#000',
      objects: [
        { id: 'a', kind: 'output', outputId: 'main', rect: { x: 0, y: 0, w: 960, h: 540 } },
        { id: 'b', kind: 'output', outputId: 42, caption: false, rect: { x: 960, y: 0, w: 960, h: 540 } },
        { id: 'c', kind: 'output', caption: 'no', rect: { x: 0, y: 540, w: 960, h: 540 } },
        // Only an Output object names a screen.
        { id: 'd', kind: 'clock', outputId: 'main', caption: false, rect: { x: 960, y: 540, w: 960, h: 540 } }
      ]
    })!
    const [a, b, c, d] = read.objects
    expect(a).toMatchObject({ kind: 'output', outputId: 'main' })
    expect(a!.caption).toBeUndefined()
    expect(b).toMatchObject({ kind: 'output', outputId: null, caption: false })
    expect(c!.outputId).toBeNull()
    expect(c!.caption).toBeUndefined()
    expect(d!.kind).toBe('clock')
    expect('outputId' in d!).toBe(false)
    expect('caption' in d!).toBe(false)
    // And through a save and a read again, unchanged.
    expect(coerceStageLayout(JSON.parse(JSON.stringify(read)))).toEqual(read)
  })
})
