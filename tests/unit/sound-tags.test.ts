/**
 * What the AudioSet tagger hears, as the session model reads it
 * (sound-tags.ts): each group the largest of its labels, each window the
 * mean of its two-second blocks.
 */
import { describe, expect, it } from 'vitest'
import { TAG_LABELS, tagBlock, tagWindow } from '../../src/main/services/transcription/sound-tags'

/** The probabilities of TAG_LABELS, by label; the rest nothing. */
const probs = (heard: Record<string, number>): Float32Array => Float32Array.from(TAG_LABELS, (l) => heard[l] ?? 0)

describe('sound tags', () => {
  it('reads each group as the largest of its labels', () => {
    const b = tagBlock(probs({ Speech: 0.2, Singing: 0.3, Choir: 0.7, 'Female singing': 0.1 }))
    expect(b.speech).toBeCloseTo(0.2, 6)
    expect(b.sing).toBeCloseTo(0.7, 6)
  })

  it('reads a window as the mean of its blocks', () => {
    // A prayer, then the choir.
    const w = tagWindow([tagBlock(probs({ Speech: 0.9, Choir: 0.1 })), tagBlock(probs({ Speech: 0.1, Choir: 0.8 }))])!
    expect(w.n).toBe(2)
    expect(w.speech).toBeCloseTo(0.5, 6)
    expect(w.sing).toBeCloseTo(0.45, 6)
  })

  it('has nothing to say of a window it heard none of', () => {
    expect(tagWindow([])).toBeNull()
  })
})
