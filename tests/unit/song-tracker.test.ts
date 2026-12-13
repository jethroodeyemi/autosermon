import { describe, expect, it } from 'vitest'
import type { Slide } from '../../src/shared/types'
import { SongTracker, type HeardKey } from '../../src/main/services/director/song-tracker'
import { lyricKeys } from '../../src/main/services/director/songs'

const slide = (text: string): Slide => ({ id: text, layers: [{ kind: 'text', text }] }) as unknown as Slide

/** Each word of `text` as a heard key, from `at`, one key every `pace` seconds. */
const sung = (text: string, at: number, pace = 0.5): HeardKey[] => lyricKeys(text).map((key, i) => ({ key, at: at + i * pace }))

const song = [
  slide('Amazing grace how sweet the sound\nThat saved a wretch like me'),
  slide('I once was lost but now am found\nWas blind but now I see'),
  slide('Twas grace that taught my heart to fear\nAnd grace my fears relieved'),
  slide('How precious did that grace appear\nThe hour I first believed')
]

describe('SongTracker', () => {
  it('puts the next slide up from the first word of a slide’s last line', () => {
    const t = new SongTracker('s', song, 0)
    t.settle(sung('Amazing grace how sweet the sound', 0))
    expect(t.target(3, true, 0)).toBeNull()
    t.settle(sung('That saved', 3.2))
    expect(t.target(4, true, 0)).toBe(1)
  })

  it('stays on the slide while its first line is still being sung', () => {
    const t = new SongTracker('s', song, 0)
    t.settle(sung('Amazing grace how', 0))
    expect(t.target(1.2, true, 0)).toBeNull()
  })

  it('carries the room on to the last line by its pace when the words of it are not heard', () => {
    const t = new SongTracker('s', song, 1)
    // Line one of slide 1 at half a second a key, then nothing comes back.
    t.settle(sung('I once was lost but now am found', 10))
    const lastWord = 10 + (lyricKeys('I once was lost but now am found').length - 1) * 0.5
    expect(t.target(lastWord + 0.2, true, 1)).toBeNull()
    expect(t.target(lastWord + 2.2, true, 1)).toBe(2)
    // The guess stands while the room's late words are still of the line it guessed past.
    t.settle([{ key: lyricKeys('found')[0], at: lastWord + 0.6 }])
    expect(t.target(lastWord + 2.6, true, 2)).toBeNull()
    // Not while the gate says nobody is singing.
    const quiet = new SongTracker('s', song, 1)
    quiet.settle(sung('I once was lost but now am found', 10))
    expect(quiet.target(lastWord + 2.2, false, 1)).toBeNull()
  })

  it('takes a guess back when the room is still on the line before the last a line’s length later', () => {
    const t = new SongTracker('s', song, 1)
    t.settle(sung('I once was lost but now am found', 10))
    const lastWord = 10 + (lyricKeys('I once was lost but now am found').length - 1) * 0.5
    expect(t.target(lastWord + 2.2, true, 1)).toBe(2)
    // The leader sings the line again.
    t.settle(sung('I once was lost but now am found', lastWord + 2.2 + 3.2))
    expect(t.target(lastWord + 2.2 + 3.2 + 4 * 0.5, true, 2)).toBe(1)
  })

  it('does not move on one stray word from another slide', () => {
    const t = new SongTracker('s', song, 0)
    t.settle(sung('Amazing grace how sweet', 0))
    t.settle([{ key: lyricKeys('believed')[0], at: 2.1 }])
    expect(t.target(2.3, true, 0)).toBeNull()
  })

  it('takes slides with the same words as one, so it never moves between copies', () => {
    const t = new SongTracker('f', [slide('Forever and ever\nOur God You are good'), slide('Forever and ever\nOur God You are good'), slide('Who is on the Lord’s side')], 0)
    t.settle(sung('Forever and ever', 0))
    expect(t.target(1.2, true, 0)).toBeNull()
    expect(t.canon[0]).toBe(t.canon[1])
  })

  it('waits for the room’s words where the song branches, until it has heard which way it goes', () => {
    // The chorus (slide 1) is followed by a verse the first time and by the bridge the second.
    const branching = [
      slide('Verse one line\nVerse one end'),
      slide('Chorus line here\nChorus last words'),
      slide('Verse two line\nVerse two end'),
      slide('Chorus line here\nChorus last words'),
      slide('Bridge line here\nBridge last words')
    ]
    const t = new SongTracker('b', branching, 1)
    t.settle(sung('Chorus line here', 0))
    t.settle(sung('Chorus last', 2))
    // Two ways on from the chorus and no telling which: the chorus stays up.
    expect(t.target(3, true, 1)).toBeNull()
    // The room goes on to the bridge, then sings the chorus again: once is not yet a habit.
    t.settle(sung('Bridge line here Bridge last words', 4))
    t.settle(sung('Chorus line here Chorus last', 8))
    expect(t.target(11, true, 3)).toBeNull()
    // Twice is: now it knows where the chorus leads.
    t.settle(sung('Bridge line here Bridge last words', 12))
    t.settle(sung('Chorus line here Chorus last', 16))
    expect(t.target(19, true, 3)).toBe(4)
  })
})
