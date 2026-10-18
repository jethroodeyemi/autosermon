/**
 * Next and Previous from the phone remote and the API, as the desk does them.
 *
 * They used to stop at the end of each item with "Already on the last slide"
 * and refuse outright while a verse was up, so a worship leader holding the
 * phone reached the end of the first song and could go no further, and a
 * reading could not be stepped at all. What is pinned here:
 *
 *  - within an item a slide steps in playback order, the arrangement included;
 *  - at either end the operator window is asked to roll into its open
 *    playlist, and the answer is read from the program, not the window;
 *  - with no window to ask, or nothing to roll into, the end still says so;
 *  - a verse steps to the verse beside the passage, across chapters, and a
 *    chapter the Bible store clamped to another is the end of the book;
 *  - a message or nothing up is left alone, with the reason.
 */
import { describe, expect, it } from 'vitest'
import { stepProgram, type StepDeps } from '../../src/main/services/server/step'
import { textSlide } from '../../src/shared/defaults'
import type { ProgramContent, ProgramState, ServiceItem, Verse } from '../../src/shared/types'

const item = (id: string, words: string[], arrangement?: string[]): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#fff',
  slides: words.map((w) => textSlide(w, { id: `${id}-${w}` })),
  arrangement: arrangement?.map((w) => `${id}-${w}`) ?? null,
  tags: [],
  createdAt: 0,
  updatedAt: 0
})

const slideOf = (it: ServiceItem, index: number): ProgramContent => ({ type: 'slide', itemId: it.id, slideIndex: index, slide: it.slides[index]! })

const verse = (book: string, chapter: number, n: number): Verse => ({
  ref: `${book} ${chapter}:${n}`,
  bookIndex: 0,
  book,
  chapter,
  verse: n,
  text: `v${n}`,
  translation: 'KJV'
})

/** A tiny Bible: John 1 has three verses, John 2 two, and John stops there (asking for 3 gives 2 back). */
const bible = async (_t: string, book: string, chapter: number): Promise<Verse[]> => {
  if (book !== 'John') return []
  const last = Math.min(chapter, 2)
  return Array.from({ length: last === 1 ? 3 : 2 }, (_x, i) => verse('John', last, i + 1))
}

/** A program, an operator window that may roll into a next item, and what was asked of it. */
const rig = (up: ProgramContent | null, items: ServiceItem[], roll?: (itemId: string, delta: 1 | -1) => ProgramContent | null) => {
  let content = up
  const shown: ProgramContent[] = []
  const rolls: Array<[string, number]> = []
  const deps: StepDeps = {
    program: {
      state: () => ({ content }) as ProgramState,
      show: (c) => {
        content = c
        shown.push(c)
      }
    },
    item: (id) => items.find((i) => i.id === id),
    chapter: bible,
    rollOnDesk: async (itemId, delta) => {
      rolls.push([itemId, delta])
      const next = roll?.(itemId, delta)
      if (next) content = next
      return 'done'
    }
  }
  return { deps, shown, rolls, now: () => content }
}

describe('remote Next and Previous', () => {
  it('steps a song in its arrangement, and asks the desk only at the ends', async () => {
    const song = item('song', ['a', 'b', 'c'], ['c', 'a', 'b'])
    const r = rig(slideOf(song, 0), [song])
    // a is second in the order c, a, b: next is b.
    expect(await stepProgram(1, r.deps)).toEqual({ ok: true, itemId: 'song', slideIndex: 2 })
    expect((r.now() as { slide: { id: string } }).slide.id).toBe('song-b')
    expect(r.rolls).toEqual([])
    // b is last: with nothing to roll into, it says so.
    expect(await stepProgram(1, r.deps)).toEqual({ ok: false, error: 'Already on the last slide.' })
    expect(r.rolls).toEqual([['song', 1]])
  })

  it('rolls into the next item of the desk’s playlist, and back onto the last slide of the one before', async () => {
    const one = item('one', ['a', 'b'])
    const two = item('two', ['x', 'y'])
    const r = rig(slideOf(one, 1), [one, two], (_id, delta) => (delta > 0 ? slideOf(two, 0) : slideOf(one, 1)))
    expect(await stepProgram(1, r.deps)).toEqual({ ok: true, itemId: 'two', slideIndex: 0 })
    expect(await stepProgram(-1, r.deps)).toEqual({ ok: true, itemId: 'one', slideIndex: 1 })
    expect(r.rolls).toEqual([
      ['one', 1],
      ['two', -1]
    ])
  })

  it('numbers a slide it rolled onto by the song order, as within an item', async () => {
    const one = item('one', ['a'])
    const song = item('song', ['a', 'b', 'c'], ['c', 'a', 'b'])
    // The desk puts the song's own first slide up (index 0 of its list), which is second in its order.
    const r = rig(slideOf(one, 0), [one, song], () => slideOf(song, 0))
    expect(await stepProgram(1, r.deps)).toEqual({ ok: true, itemId: 'song', slideIndex: 1 })
  })

  it('says the window did not answer, unless the slide moved anyway', async () => {
    const one = item('one', ['a'])
    const two = item('two', ['x'])
    const r = rig(slideOf(one, 0), [one, two])
    r.deps.rollOnDesk = async () => 'timeout'
    expect(await stepProgram(-1, r.deps)).toEqual({ ok: false, error: 'AutoSermon did not answer. Try again.' })
    // A roll that put the next item up but answered late is still the step it was.
    const moved = rig(slideOf(one, 0), [one, two])
    moved.deps.rollOnDesk = async () => {
      moved.deps.program!.show(slideOf(two, 0))
      return 'timeout'
    }
    expect(await stepProgram(1, moved.deps)).toEqual({ ok: true, itemId: 'two', slideIndex: 0 })
  })

  it('steps a reading verse by verse, into the next chapter, and stops at the end of the book', async () => {
    const r = rig({ type: 'scripture', verses: [verse('John', 1, 2), verse('John', 1, 3)], ref: 'John 1:2-3', translation: 'KJV' }, [])
    expect(await stepProgram(1, r.deps)).toEqual({ ok: true, ref: 'John 2:1' })
    expect(await stepProgram(1, r.deps)).toEqual({ ok: true, ref: 'John 2:2' })
    // John 3 comes back as John 2: the end of the book, and the verse stays.
    expect(await stepProgram(1, r.deps)).toEqual({ ok: false, error: 'Already on the last verse.' })
    expect(await stepProgram(-1, r.deps)).toEqual({ ok: true, ref: 'John 2:1' })
    expect(await stepProgram(-1, r.deps)).toEqual({ ok: true, ref: 'John 1:3' })
    expect(r.shown.at(-1)).toMatchObject({ type: 'scripture', ref: 'John 1:3', translation: 'KJV', verses: [{ verse: 3 }] })
  })

  it('leaves a message, or nothing, alone and says why', async () => {
    const r = rig({ type: 'message', text: 'hello' }, [])
    expect(await stepProgram(1, r.deps)).toEqual({ ok: false, error: 'Next and Previous work only on slides and verses.' })
    expect(r.shown).toEqual([])
    expect(await stepProgram(1, rig(null, []).deps)).toEqual({ ok: false, error: 'No slide is showing.' })
  })
})
