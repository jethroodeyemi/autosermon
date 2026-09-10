/**
 * The words-alone ruler the song replays score the screens with.
 *
 * It exists because the name-and-stretch ruler scored one false entry right on
 * one playlist and wrong on another. What it has to get right is small and
 * worth pinning: a moment counts only when the captions hold a playlist
 * slide's words, the slide up is judged on its own words, a song up on the
 * wrong line is told apart from the right line, and talk that happens to
 * share a word with a song does not make a moment.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '@shared/defaults'

const { referenceOf, slideKeys, wordsUp } = await import('../asr/song-truth.mjs')

const RIVER = 'There is a river flowing from the throne\nIt carries healing to the barren land'
const BONES = 'Every dry bone stands and breathes again\nThe valley rises up to sing'

const item = { id: 'i1', kind: 'song', name: 'River', slides: [textSlide(RIVER), textSlide(BONES)] }
const reference = item.slides.map(slideKeys).filter((keys: Set<string>) => keys.size >= 3)

const said = [
  { at: 10, text: 'there is a river flowing from the throne it carries healing' },
  { at: 40, text: 'every dry bone stands and breathes again the valley rises' },
  { at: 70, text: 'now turn with me to the book of acts chapter two' }
]

const showing = (slide: number | null) => () => (slide === null ? null : { itemId: 'i1', slide })

describe('wordsUp', () => {
  it('counts only the moments the captions place a song', () => {
    // Ticks at 10…75, each hearing six seconds either side: the captions at 10
    // reach ticks 10 and 15, those at 40 reach 35, 40 and 45, and the sermon at
    // 70 places nothing.
    const counts = wordsUp(said, reference, [item], showing(0), 10, 75)
    expect(counts.placed).toBe(5)
  })

  it('tells the right line from the right song on the wrong line', () => {
    // One slide held up throughout: right while it is sung, and only the right
    // song while the other one is.
    expect(wordsUp(said, reference, [item], showing(0), 10, 75)).toEqual({ placed: 5, words: 2, song: 5, blank: 0 })
    expect(wordsUp(said, reference, [item], showing(1), 10, 75)).toEqual({ placed: 5, words: 3, song: 5, blank: 0 })
  })

  it('counts a blank screen while a song is sung', () => {
    expect(wordsUp(said, reference, [item], showing(null), 10, 75)).toEqual({ placed: 5, words: 0, song: 0, blank: 5 })
  })

  it('places moments from both playlists, whichever one the app was given', () => {
    const truth = {
      songs: [{ at: 0, title: 'River', lines: RIVER.split('\n').concat(BONES.split('\n')) }]
    }
    // No map for this service, so both playlists are the transcript's — and the
    // reference still holds every slide of them.
    const both = referenceOf(truth, 'no-such-service')
    expect(both.length).toBeGreaterThanOrEqual(2)
    expect(wordsUp(said, both, [item], showing(0), 10, 75).placed).toBe(5)
  })
})
