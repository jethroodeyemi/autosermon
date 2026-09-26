/**
 * What tier 2 reads when the app hands it paragraphs.
 *
 * The detector is given the last three paragraphs joined, again each time one
 * grows, so the lines overlap. `newWordsOf` is how the window keeps only what
 * each line added.
 */
import { describe, expect, it } from 'vitest'
import { newWordsOf, newlySaid, overlapScore } from '../../src/main/services/transcription/detect'

describe('newWordsOf', () => {
  it('is the growth when a paragraph grows', () => {
    expect(newWordsOf('For God so loved the world', 'For God so loved the world that he gave')).toBe('that he gave')
  })

  it('is the new paragraph when the oldest leaves the window', () => {
    expect(newWordsOf('one two. three four. five six.', 'three four. five six. seven eight.')).toBe('seven eight.')
  })

  it('ignores case and punctuation the settled reading changed, and returns the line’s own words', () => {
    expect(newWordsOf('and he said', 'And he said, Behold I come')).toBe('Behold I come')
  })

  it('is the whole line when the two share nothing, as one-window-at-a-time lines do', () => {
    expect(newWordsOf('turn to Revelation 10', 'verse 2 please')).toBe('verse 2 please')
    expect(newWordsOf('', 'the first line')).toBe('the first line')
  })

  it('is nothing when the same paragraph is handed over again', () => {
    expect(newWordsOf('I can do all things', 'I can do all things')).toBe('')
  })
})

describe('newlySaid', () => {
  it('leaves out what the line before already held', () => {
    const before = [{ ref: 'Genesis 1:1' }, { ref: 'Exodus 1:1' }]
    const now = [{ ref: 'Genesis 1:1' }, { ref: 'Exodus 1:1' }, { ref: 'Leviticus 1:1' }]
    expect(newlySaid(now, before).map((d) => d.ref)).toEqual(['Leviticus 1:1'])
  })

  it('counts, so a reference said again is new', () => {
    const before = [{ ref: 'Genesis 1:1' }]
    const now = [{ ref: 'Genesis 1:1' }, { ref: 'Genesis 1:1' }]
    expect(newlySaid(now, before).map((d) => d.ref)).toEqual(['Genesis 1:1'])
  })
})

/*
 * The King James is the default translation and preachers quote it in the
 * English they speak: "comes" for "cometh", "loves" for "loveth".
 */
describe('comparing what was said with the King James', () => {
  it('reads "comes" and "cometh" as one word', () => {
    expect(overlapScore('My help comes from the Lord', 'My help cometh from the LORD, which made heaven and earth.')).toBeGreaterThanOrEqual(0.25)
  })

  it('still treats "there" and "have" as the little words they are', () => {
    expect(overlapScore('there have been', 'there have been')).toBe(0)
  })
})
