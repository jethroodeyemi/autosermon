/**
 * Disabled slides (the slide menu's Disable), 21 Dec.
 *
 * A click still puts one up. Nothing else does: Next and Previous pass over
 * it at the desk, on the phone, by voice and by request, the stage screens do
 * not name it as the next slide, and automatic following reads past it.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import { nextSlideOf, slideBeside, stepSlide } from '../../src/shared/stage'
import type { ProgramContent, ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import { coerceSlide } from '../../src/main/services/formats'
import { stepProgram } from '../../src/main/services/server/step'
import { DeckFollower, followerOf, type DeckMove } from '../../src/main/services/director/deck'
import { SongIndex, songRuns } from '../../src/main/services/director/songs'
import { slideLines } from '../../src/main/services/director/song-tracker'
import { itemLookup, stepEntry } from '../../src/renderer/src/lib/runningOrder'
import { sectionTarget } from '../../src/renderer/src/lib/sections'
import { remoteRoll, useStore } from '../../src/renderer/src/store'
import { defaultSettings } from '../../src/shared/defaults'

/** An item whose slides are named by letters; a lower-case one is disabled. */
const item = (id: string, letters: string, extra: Partial<ServiceItem> = {}): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#fff',
  slides: [...letters].map((c) => ({
    ...textSlide(`${c} words`, { id: `${id}-${c}` }),
    ...(c === c.toLowerCase() ? { disabled: true } : {})
  })),
  arrangement: null,
  tags: [],
  createdAt: 0,
  updatedAt: 0,
  ...extra
})
const up = (it: ServiceItem, index: number): Extract<ProgramContent, { type: 'slide' }> => ({ type: 'slide', itemId: it.id, slideIndex: index, slide: it.slides[index]! })

describe('stepping', () => {
  it('passes over disabled slides, both ways, and off either end', () => {
    const { slides } = item('s', 'AbcDEf')
    expect(stepSlide(slides, 0, 1)).toBe(3)
    expect(stepSlide(slides, 3, 1)).toBe(4)
    expect(stepSlide(slides, 4, 1)).toBe(-1)
    expect(stepSlide(slides, 3, -1)).toBe(0)
    expect(stepSlide(slides, 0, -1)).toBe(-1)
    expect(stepSlide(slides, 0, 2)).toBe(4)
    // From a disabled slide put up by hand.
    expect(stepSlide(slides, 2, 1)).toBe(3)
    expect(stepSlide(slides, 2, -1)).toBe(0)
  })

  it('finds the first and the last that are not disabled', () => {
    const { slides } = item('s', 'aBCd')
    expect(stepSlide(slides, -1, 1)).toBe(1)
    expect(stepSlide(slides, slides.length, -1)).toBe(2)
    expect(stepSlide(item('none', 'abc').slides, -1, 1)).toBe(-1)
    expect(stepSlide([], -1, 1)).toBe(-1)
  })

  it('the stage screens name the next slide that is not disabled', () => {
    const song = item('s', 'AbC')
    expect(nextSlideOf(song, up(song, 0))).toMatchObject({ slideIndex: 2, slide: { id: 's-C' } })
    expect(nextSlideOf(song, up(song, 1)), 'from the disabled one').toMatchObject({ slideIndex: 2 })
    expect(slideBeside(song, up(song, 2), -1)).toMatchObject({ slideIndex: 0 })
    const ends = item('e', 'Ab')
    expect(nextSlideOf(ends, up(ends, 0))).toBeNull()
  })

  it('and in the order a song is arranged', () => {
    const song = item('s', 'AbC', { arrangement: ['s-A', 's-b', 's-C', 's-b', 's-A'] })
    expect(nextSlideOf(song, up(song, 0))).toMatchObject({ slideIndex: 2, slide: { id: 's-C' } })
    expect(nextSlideOf(song, { ...up(song, 2), slideIndex: 2 })).toMatchObject({ slideIndex: 4, slide: { id: 's-A' } })
  })
})

describe('the phone remote and the API', () => {
  const rig = (first: ProgramContent, it: ServiceItem) => {
    let content: ProgramContent | null = first
    const rolls: number[] = []
    return {
      rolls,
      now: () => (content?.type === 'slide' ? content.slideIndex : null),
      deps: {
        program: { state: () => ({ content }) as ProgramState, show: (c: ProgramContent) => void (content = c) },
        item: () => it,
        chapter: async () => [],
        rollOnDesk: async (_id: string, delta: 1 | -1) => {
          rolls.push(delta)
          return 'done' as const
        }
      }
    }
  }

  it('step past them, and roll on when only disabled slides are left', async () => {
    const song = item('s', 'AbCd')
    const r = rig(up(song, 0), song)
    expect(await stepProgram(1, r.deps)).toMatchObject({ ok: true, slideIndex: 2 })
    await stepProgram(1, r.deps)
    expect(r.rolls).toEqual([1])
    expect(await stepProgram(-1, r.deps)).toMatchObject({ ok: true, slideIndex: 0 })
  })
})

describe('the desk', () => {
  const first = useStore.getState()
  afterEach(() => useStore.setState(first, true))

  /** The store with these items in one playlist, and what it sends live. */
  const desk = (items: ServiceItem[], live: ProgramContent | null, extra: Record<string, unknown> = {}) => {
    const sent: Array<[string, number]> = []
    useStore.setState({
      items,
      playlists: [{ id: 'pl', name: 'Sunday', itemIds: items.map((i) => i.id), createdAt: 0, updatedAt: 0 }] as never,
      activePlaylistId: 'pl',
      activeItemId: items[0]!.id,
      activeEntry: 0,
      liveCopy: null,
      cued: false,
      selectedSlideIndex: 0,
      program: { ...first.program, content: live },
      goLiveSlide: async (id: string, index: number) => void sent.push([id, index]),
      ...extra
    })
    return sent
  }

  it('Next and Previous pass over them', async () => {
    const song = item('s', 'AbC')
    const sent = desk([song], up(song, 0))
    await useStore.getState().nextSlide()
    expect(sent).toEqual([['s', 2]])
    const back = desk([song], up(song, 2))
    await useStore.getState().prevSlide()
    expect(back).toEqual([['s', 0]])
  })

  it('Next rolls into the next item at its first slide that is not disabled, past an item with none', async () => {
    const [a, off, b] = [item('a', 'Ab'), item('off', 'xy'), item('b', 'cDe')]
    const sent = desk([a, off, b], up(a, 0))
    await useStore.getState().nextSlide()
    expect(sent).toEqual([['b', 1]])
    const back = desk([a, off, b], up(b, 1), { activeItemId: 'b', activeEntry: 2 })
    await useStore.getState().prevSlide()
    expect(back).toEqual([['a', 0]])
    const phone = desk([a, off, b], up(a, 0))
    expect(await remoteRoll('a', 1)).toBe(true)
    expect(phone).toEqual([['b', 1]])
  })

  it('an item just opened starts at the first that is not disabled', async () => {
    const song = item('s', 'abC')
    const sent = desk([song], null, { cued: true })
    await useStore.getState().nextSlide()
    expect(sent).toEqual([['s', 2]])
  })

  it('a running order passes over an item whose every slide is disabled', () => {
    const items = [item('a', 'A'), item('off', 'xy'), item('b', 'B')]
    const playlist = { id: 'pl', name: '', itemIds: ['a', 'off', 'b'], createdAt: 0, updatedAt: 0 } as never
    expect(stepEntry(playlist, itemLookup(items), 0, 1)).toMatchObject({ item: { id: 'b' }, at: 2 })
  })

  it('a section key goes to the section’s first slide that is not disabled', () => {
    const songs = defaultSettings().songs
    const group = songs.groups.find((g) => g.enabled && g.key.length === 1)!
    const song = item('s', 'aBC')
    song.slides = song.slides.map((slide) => ({ ...slide, group: group.name }))
    const press = { key: group.key, ctrlKey: false, metaKey: false, altKey: false }
    expect(sectionTarget({ ...songs, hotkeysEnabled: true }, song, press)).toBe(1)
  })
})

describe('kept in files', () => {
  it('a disabled slide stays disabled; any other value is not', () => {
    const slide = textSlide('Words', { id: 's' })
    expect(coerceSlide({ ...slide, disabled: true })?.disabled).toBe(true)
    expect(coerceSlide({ ...slide, disabled: 'yes' })).not.toHaveProperty('disabled')
    expect(coerceSlide(slide)).not.toHaveProperty('disabled')
  })
})

describe('automatic following', () => {
  it('a song’s disabled slides have no lines to follow', () => {
    const song = item('s', 'AB')
    song.slides[0] = { ...textSlide('Silver rivers running over', { id: 's-A' }), disabled: true }
    song.slides[1] = textSlide('Golden mountains standing taller', { id: 's-B' })
    expect(slideLines(song.slides[0]!)).toEqual([])
    expect(slideLines(song.slides[1]!)).toEqual(['Golden mountains standing taller'])
    expect([...songRuns(song)].some((run) => run.includes('silver'))).toBe(false)
    const index = new SongIndex([song])
    expect(index.match('silver rivers running over', null)?.slideIndex).toBeUndefined()
    expect(index.match('golden mountains standing taller', null)?.slideIndex).toBe(1)
  })

  const deck = (disabled: number[]): ServiceItem => ({
    ...item('deck', ''),
    kind: 'presentation',
    slides: [
      'Opening Words\nWelcome to the series',
      'Copper Anchors\nAnchors grip the harbour floor',
      'Lighthouse Keepers\nLamp burning through stormy nights',
      'Harvest Baskets\nOrchards bending under autumn fruit'
    ].map((text, i) => ({ ...textSlide(text, { id: `d${i}`, title: text.split('\n')[0] }), ...(disabled.includes(i) ? { disabled: true } : {}) }))
  })
  const told = (follower: DeckFollower, text: string, at = 60_000): DeckMove[] => follower.requests(`line-${at}`, text, at)

  it('a deck with none disabled is followed as before', () => {
    expect(followerOf(deck([])).constructor).toBe(DeckFollower)
  })

  it('“next slide” goes past a disabled one, and is told by the item’s own numbers', () => {
    const follower = followerOf(deck([1]))
    follower.sync(0, 0)
    expect(told(follower, 'Next slide please.')).toMatchObject([{ to: 2, why: 'next' }])
    follower.moved(2, 60_000, 'next')
    expect(follower.slide).toBe(2)
    expect(told(follower, 'Next slide please.', 120_000)).toMatchObject([{ to: 3 }])
  })

  it('goes on from a disabled slide the operator put up', () => {
    const follower = followerOf(deck([1]))
    follower.sync(1, 0)
    expect(told(follower, 'Next slide please.')).toMatchObject([{ to: 2 }])
    const start = followerOf(deck([0]))
    start.sync(0, 0)
    expect(start.slide).toBeNull()
    expect(told(start, 'Next slide please.')).toMatchObject([{ to: 1 }])
  })

  it('the words of a disabled slide do not put it up', () => {
    const say = (follower: DeckFollower, text: string): number[] => {
      const moves: number[] = []
      text.split(' ').forEach((_, i, words) => {
        if (i % 4) return
        const at = 60_000 + i * 250
        const move = follower.hear(words.slice(i, i + 4).join(' '), at)
        if (!move) return
        moves.push(move.to)
        follower.moved(move.to, at, move.why)
      })
      return moves
    }
    const words = 'copper anchors anchors grip the harbour floor'
    const plain = followerOf(deck([]))
    plain.sync(0, 0)
    expect(say(plain, words)).toEqual([1])
    const off = followerOf(deck([1]))
    off.sync(0, 0)
    expect(say(off, words)).toEqual([])
    expect(say(off, 'lighthouse keepers lamp burning through stormy nights')).toEqual([2])
  })
})
