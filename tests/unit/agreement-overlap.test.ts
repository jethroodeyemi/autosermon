/**
 * Settled words that come back with different times.
 *
 * Whisper's word timing moves by a few tenths of a second between passes over
 * the same audio. A boundary drawn in time alone let the last settled word or
 * two slip back into the open set and get settled again — a real transcript
 * read "Morning Church. Morning Church. Please open Morning Church." The
 * settled words have to be recognised by what they are, not only by when.
 */
import { describe, expect, it } from 'vitest'
import { Agreement, joinWords, type Word } from '../../src/main/services/transcription/agreement'

const at = (text: string, start: number, end: number): Word => ({ text, start, end })

/** Everything a sequence of passes settles, in order. */
const settledBy = (a: Agreement, passes: Array<[Word[], number]>): string =>
  joinWords(passes.flatMap(([words, head]) => a.update(words, head).confirmed))

describe('Agreement with drifting word times', () => {
  it('does not settle a word again because its time moved', () => {
    const a = new Agreement()
    const opening = [at('Good', 0, 0.4), at('morning', 0.5, 1.0), at('church', 1.1, 1.6)]
    expect(settledBy(a, [[opening, 2], [[...opening, at('please', 1.8, 2.2)], 2.5]])).toBe('Good morning church')

    // The next passes hear "church" starting later than it ended before, then
    // "please open your". Only the new words may settle — "church" never twice.
    const later = settledBy(a, [
      [[at('church', 1.5, 2.0), at('please', 2.1, 2.5), at('open', 2.6, 3.0)], 3.2],
      [[at('church', 1.5, 2.0), at('please', 2.1, 2.5), at('open', 2.6, 3.0), at('your', 3.1, 3.4)], 3.6]
    ])
    expect(later).toBe('please open')
  })

  it('recognises a run of several settled words coming back', () => {
    const a = new Agreement()
    const first = [at('please', 0, 0.4), at('open', 0.5, 0.9), at('your', 1.0, 1.3), at('Bibles', 1.4, 1.9)]
    expect(settledBy(a, [[first, 2], [first, 2.5]])).toBe('please open your Bibles')
    // Everything drifted half a second later, and the sentence went on.
    const drifted = first.map((w) => at(w.text, w.start + 0.5, w.end + 0.5))
    const more = settledBy(a, [
      [[...drifted, at('to', 2.5, 2.7)], 3],
      [[...drifted, at('to', 2.5, 2.7), at('the', 2.8, 3.0)], 3.3]
    ])
    expect(more).toBe('to')
  })

  it('forgets the words at a new utterance, and keeps the boundary', () => {
    /*
     * The audio before a pause is dropped, so a phrase said again after it is
     * the preacher repeating it — "Genesis one one" six times is six lines —
     * and must not be taken for a settled word come back.
     */
    const phrase = (from: number): Word[] => [at('Genesis', from, from + 0.5), at('one', from + 0.6, from + 0.8), at('one', from + 0.9, from + 1.1)]
    const a = new Agreement()
    expect(settledBy(a, [[phrase(0), 1.2], [phrase(0), 1.6]])).toBe('Genesis one one')
    expect(a.flush()).toEqual([])
    a.beginUtterance(2)
    expect(a.settledUntil).toBeCloseTo(2, 5)
    expect(settledBy(a, [[phrase(2), 3.2], [phrase(2), 3.6]])).toBe('Genesis one one')
  })

  it('strips every remembered run at the head, not only the first', () => {
    // Two settled runs come back together, with a new word after them.
    const a = new Agreement()
    const first = [at('please', 0, 0.4), at('open', 0.5, 0.9)]
    expect(settledBy(a, [[first, 1], [first, 1.4]])).toBe('please open')
    const second = [at('your', 1.0, 1.3), at('Bibles', 1.4, 1.9)]
    expect(settledBy(a, [[[...first, ...second], 2], [[...first, ...second], 2.4]])).toBe('your Bibles')
    const back = [
      at('please', 0.8, 1.1), at('open', 1.2, 1.5), at('your', 1.6, 1.9), at('Bibles', 2.0, 2.3), at('to', 2.4, 2.6)
    ]
    expect(settledBy(a, [[back, 2.8], [back, 3.2]])).toBe('to')
  })
})
