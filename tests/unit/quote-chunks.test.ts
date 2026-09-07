/**
 * The pieces a quoted verse is looked for in.
 *
 * The window handed to the paraphrase matcher is several recogniser lines, and
 * it used to be embedded whole: "My help comes from the Lord" names Psalm
 * 121:2 at 98 on its own and does not reach the top six inside two hundred
 * words of preaching around it.
 */
import { describe, expect, it } from 'vitest'
import { chunkWords, quoteChunks } from '../../src/main/services/transcription/detect'

const words = (n: number): string[] => Array.from({ length: n }, (_, i) => `w${i}`)

describe('chunkWords', () => {
  it('is one chunk when the window fits', () => {
    expect(chunkWords(words(10), 6, 0)).toEqual([words(10).join(' ')])
  })
  it('gives nothing below the floor', () => {
    expect(chunkWords(words(3), 6, 0)).toEqual([])
  })
  it('overlaps by half so a phrase is never only ever cut in two', () => {
    const got = chunkWords(words(20), 6, 10)
    expect(got[0]).toBe(words(10).join(' '))
    expect(got[1]).toBe(words(20).slice(5, 15).join(' '))
  })
})

describe('quoteChunks', () => {
  it('asks at several scales when no maximum is set', () => {
    const got = quoteChunks(words(40), 6, 0)
    const sizes = new Set(got.map((c) => c.split(' ').length))
    expect(sizes.size).toBeGreaterThan(1)
    expect(Math.min(...sizes)).toBeLessThanOrEqual(8)
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(22)
  })

  it('honours a maximum the operator set', () => {
    const got = quoteChunks(words(40), 6, 10)
    expect(got.every((c) => c.split(' ').length <= 10)).toBe(true)
  })

  it('only asks about pieces reaching into the newest line', () => {
    const got = quoteChunks(words(60), 6, 0, 40)
    // Nothing wholly inside the first forty words, which were asked about when
    // they were new.
    expect(got.every((c) => Number(c.split(' ').pop()!.slice(1)) >= 40)).toBe(true)
    expect(got.length).toBeGreaterThan(0)
  })

  it('still spans the join, so a quote split across two lines is found whole', () => {
    const got = quoteChunks(words(60), 6, 0, 40)
    expect(got.some((c) => Number(c.split(' ')[0].slice(1)) < 40)).toBe(true)
  })

  it('never drops everything when the prior count overshoots', () => {
    expect(quoteChunks(words(30), 6, 0, 999).length).toBeGreaterThan(0)
  })
})
