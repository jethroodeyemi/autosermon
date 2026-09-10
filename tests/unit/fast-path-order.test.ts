/**
 * Where an unsettled line may move the screens within the song that is up.
 *
 * One slide forward on order alone, as before. Anywhere else in the song —
 * a chorus coming round, a slide the choir skipped to — only when that slide's
 * own words carry more of the newest word pairs than the slide already up.
 * Never straight back to the slide just left. The lyrics are invented; what is
 * pinned is the rule, and that a window laid across two slides never counts
 * as either of them.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '@shared/defaults'
import { SongIndex, fastMove, staleReturn, wordsDecide } from '../../src/main/services/director/songs'

const song = {
  id: 'song',
  kind: 'song',
  name: 'The River',
  slides: [
    textSlide('The river runs from the mountain\nDown to the valley below'),
    textSlide('Every stone along the water\nSings of the rain that fell'),
    textSlide('Carry me over the river\nCarry me home again'),
    textSlide('Lanterns burn along the harbour\nShips come in with the tide')
  ]
} as never

const index = new SongIndex([song])
const at = (slideIndex: number) => ({ itemId: 'song', slideIndex })

describe('a slide judged on its own words', () => {
  it('counts the newest pairs a slide carries', () => {
    const heard = 'sings of the rain that fell carry me over the river carry me home again'
    expect(index.pairsOnSlide(heard, 'song', 2)).toBeGreaterThan(index.pairsOnSlide(heard, 'song', 1))
  })

  it('never counts a pair that only exists across two slides', () => {
    // "fell carry" is the join between slides 1 and 2, and nothing else.
    expect(index.pairsOnSlide('fell carry', 'song', 1)).toBe(0)
    expect(index.pairsOnSlide('fell carry', 'song', 2)).toBe(0)
  })
})

describe('whether the words decide a move', () => {
  it('needs the target to carry more of the newest pairs than the slide up', () => {
    expect(wordsDecide(3, 1)).toBe(true)
    // A tie is a repeated line printed twice; picking one of them is worse than staying.
    expect(wordsDecide(2, 2)).toBe(false)
    expect(wordsDecide(0, 0)).toBe(false)
  })
})

describe('an unsettled move within the song up', () => {
  it('takes the next slide on order alone', () => {
    expect(fastMove(at(1), at(2), null, 30_000, 0, 5)).toBe(true)
  })

  it('goes further ahead only when the words decide it', () => {
    expect(fastMove(at(0), at(2), null, 30_000, 3, 1)).toBe(true)
    expect(fastMove(at(0), at(2), null, 30_000, 1, 1)).toBe(false)
  })

  it('follows a chorus coming round when the words decide it', () => {
    expect(fastMove(at(3), at(2), null, 30_000, 3, 0)).toBe(true)
    expect(fastMove(at(3), at(2), null, 30_000, 0, 0)).toBe(false)
  })

  it('never goes straight back to the slide just left', () => {
    const left = { ...at(1), at: 10_000 }
    expect(fastMove(at(2), at(1), left, 13_000, 9, 0)).toBe(false)
    // Five seconds on, the chorus may genuinely have come round.
    expect(fastMove(at(2), at(1), left, 16_000, 9, 0)).toBe(true)
  })
})

describe('a settled line naming the slide an unsettled move just left', () => {
  it('is older audio than the move, not a correction', () => {
    const left = { ...at(1), at: 10_000, settled: false }
    expect(staleReturn(left, at(1), 14_000)).toBe(true)
    expect(staleReturn(left, at(1), 17_000)).toBe(false)
    expect(staleReturn(left, at(2), 14_000)).toBe(false)
  })

  it('is a correction when settled words moved the screens off it', () => {
    expect(staleReturn({ ...at(1), at: 10_000, settled: true }, at(1), 12_000)).toBe(false)
  })
})
