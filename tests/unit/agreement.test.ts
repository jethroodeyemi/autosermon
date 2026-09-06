/**
 * Which words a live transcript may call final.
 *
 * The rule under test is LocalAgreement: a word is settled once two passes
 * over the growing buffer agree on it, or once it is old enough that nobody is
 * still reconsidering it. What matters is the failure it prevents — a final
 * line that later turns out to be wrong — and the one it must not cause: words
 * that never settle while somebody keeps talking.
 */
import { describe, expect, it } from 'vitest'
import { Agreement, SETTLE_AFTER_SECONDS, joinWords, wordKey, type Word } from '../../src/main/services/transcription/agreement'

/** Words at one per second from `from`, as the model would time them. */
const words = (text: string, from = 0): Word[] =>
  text
    .split(' ')
    .filter(Boolean)
    .map((w, i) => ({ text: w, start: from + i, end: from + i + 0.9 }))

describe('wordKey', () => {
  it('treats spelling as agreement, not punctuation or case', () => {
    expect(wordKey('Lord,')).toBe(wordKey('lord'))
    expect(wordKey('"mercy."')).toBe('mercy')
    expect(wordKey('endureth')).not.toBe(wordKey('endured'))
  })
})

describe('Agreement', () => {
  it('settles nothing on one pass', () => {
    const a = new Agreement()
    const first = a.update(words('give thanks unto the Lord'), 5)
    expect(first.confirmed).toEqual([])
    expect(joinWords(first.tail)).toBe('give thanks unto the Lord')
  })

  it('settles the prefix two passes agree on, and shows the rest', () => {
    const a = new Agreement()
    // Heads chosen so nothing is old enough to settle on its own yet.
    a.update(words('give thanks unto the lord for'), 5.5)
    const second = a.update(words('give thanks unto the Lord, for he is good'), 8.5)
    expect(joinWords(second.confirmed)).toBe('give thanks unto the Lord, for')
    expect(joinWords(second.tail)).toBe('he is good')
  })

  it('never settles a word the passes disagree on', () => {
    // The model heard "mess" the first time and "mercy" the second: the
    // sentence is settled up to the word before it, and no further.
    const a = new Agreement()
    a.update(words('for his mess endureth'), 4)
    const second = a.update(words('for his mercy endureth forever'), 6)
    expect(joinWords(second.confirmed)).toBe('for his')
    expect(joinWords(second.tail)).toBe('mercy endureth forever')
  })

  it('does not settle the same words twice', () => {
    const a = new Agreement()
    a.update(words('give thanks unto the lord'), 5)
    a.update(words('give thanks unto the lord for he'), 7)
    const third = a.update(words('give thanks unto the lord for he is good'), 9)
    // "give thanks unto the lord" went out last time; only the new agreement goes now.
    expect(joinWords(third.confirmed)).toBe('for he')
  })

  it('survives the model dropping the start of the buffer', () => {
    /*
     * Whisper occasionally leaves out the opening clause of a long window.
     * Words already settled stay settled; the pass simply agrees on nothing
     * new until the model finds its feet again.
     */
    const a = new Agreement()
    a.update(words('you can move every part of your body'), 8)
    a.update(words('you can move every part of your body still walking'), 10)
    const dropped = a.update(words('still walking as the Lord has intended', 6), 12)
    // "still walking" was heard by both passes and never settled: it settles.
    // Nothing before it is settled again, and nothing after it is guessed.
    expect(joinWords(dropped.confirmed)).toBe('still walking')
    expect(a.settledUntil).toBeCloseTo(7.9, 1)
  })

  it('settles words that have waited too long even without agreement', () => {
    const a = new Agreement()
    const long = words('a b c d e f g h i j k l m n o p')
    a.update(long, 16)
    // A second pass that disagrees from the first word — yet the oldest words
    // are older than anybody is still reconsidering.
    const second = a.update(words('x b c d e f g h i j k l m n o p'), 16 + SETTLE_AFTER_SECONDS)
    expect(second.confirmed.length).toBeGreaterThan(0)
    expect(second.confirmed.every((w) => w.end <= 16)).toBe(true)
  })

  it('flushes what is left when the utterance ends', () => {
    const a = new Agreement()
    a.update(words('give thanks unto the lord'), 5)
    a.update(words('give thanks unto the lord for he is good'), 9)
    const rest = a.flush()
    expect(joinWords(rest)).toBe('for he is good')
    // And nothing is left to flush twice.
    expect(a.flush()).toEqual([])
  })
})

describe('joinWords', () => {
  it('reads as the model wrote it', () => {
    expect(joinWords(words('He said , " Oh , give thanks . "'))).toBe('He said, " Oh, give thanks. "')
  })
})
