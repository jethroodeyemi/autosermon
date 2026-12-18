/**
 * A chapter's first verse asked for outright goes up from the unsettled words,
 * also when the chapter was named alone just before it (17 Dec 2026, zero
 * latency).
 *
 * A chapter named alone is held from Auto live for the operator (see
 * Detection.chapterOpening), since the reader may begin anywhere in it. When
 * the words then ask for its first verse, that verse is the one to put up. It
 * was not: in the same words the chapter came first and the verse was dropped
 * as the same reference, and after settled words that named the chapter the
 * unsettled words' verse was taken for the chapter they had read. Over 28
 * services two such verses went up 3.7 and 4.5 s late, from the settled words.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines, raised, raisedAt } from './detector-harness'

describe('a first verse asked for after its chapter was named alone', () => {
  it('in the same words is the verse, not the chapter held', () => {
    expect(raised(lines([[0, 'Let us turn to Romans chapter eight. Romans chapter eight from verse one']]))).toEqual(['Romans 8:1'])
  })

  it('after the chapter settled goes up with the words that ask for it', () => {
    const found = detectionsOf(
      lines([
        [0, 'Let us turn to Romans, in chapter eight.', true],
        [600, 'Let us turn to Romans, in chapter eight. And verse one'],
        [1100, 'Let us turn to Romans, in chapter eight. And verse one says']
      ])
    )
    const verse = found.find((d) => d.ref === 'Romans 8:1' && !d.chapterOpening)
    expect(verse && raisedAt.get(verse)).toBe(600)
  })

  it('while a chapter named alone is still held', () => {
    expect(raised(lines([[0, 'Let us turn to Romans chapter eight and we see.', true]]))).toEqual(['Romans 8:1 (opening)'])
  })
})
