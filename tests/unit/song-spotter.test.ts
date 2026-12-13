import { describe, expect, it } from 'vitest'
import type { ServiceItem } from '../../src/shared/types'
import { SongSpotter } from '../../src/main/services/director/song-spotter'
import type { HeardKey } from '../../src/main/services/director/song-tracker'
import { lyricKeys } from '../../src/main/services/director/songs'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({ id, kind: 'song', name: id, slides: slides.map((text, i) => ({ id: `${id}-${i}`, layers: [{ kind: 'text', text }] })) }) as unknown as ServiceItem

/** Words heard from `at`, one every half second. */
const heard = (text: string, at: number): HeardKey[] => lyricKeys(text).map((key, i) => ({ key, at: at + i * 0.5 }))

const AMAZING = song('amazing', 'Amazing grace how sweet the sound\nThat saved a wretch like me', 'I once was lost but now am found\nWas blind but now I see')
const OTHER = song('other', 'Great is thy faithfulness O God my Father\nThere is no shadow of turning with thee')

describe('song spotter', () => {
  it('says whether three of the song’s words were heard in its order', () => {
    const spotter = new SongSpotter()
    spotter.setSongs([AMAZING, OTHER], [AMAZING, OTHER])
    // The song's words, but never two of them in its order.
    spotter.hear(heard('sound grace wretch amazing saved sweet', 10), true)
    const scattered = spotter.best()
    expect(scattered?.itemId).toBe('amazing')
    expect(scattered?.inOrder).toBe(false)

    spotter.forget()
    spotter.hear(heard('once was lost but now am found', 30), true)
    expect(spotter.best()?.inOrder).toBe(true)
  })

  it('leads by its margin over other songs, not over a second copy of itself in the list', () => {
    const copy = song('amazing-2', 'Amazing grace how sweet the sound\nThat saved a wretch like me', 'I once was lost but now am found\nWas blind but now I see')
    const words = heard('amazing grace how sweet the sound that saved a wretch like me', 10)
    const alone = new SongSpotter()
    alone.setSongs([AMAZING, OTHER], [AMAZING, OTHER, copy])
    alone.hear(words, true)
    const twice = new SongSpotter()
    twice.setSongs([AMAZING, copy, OTHER], [AMAZING, OTHER, copy])
    twice.hear(words, true)
    const a = alone.best()!
    const b = twice.best()!
    expect(['amazing', 'amazing-2']).toContain(b.itemId)
    expect(b.margin).toBeCloseTo(a.margin, 5)
    expect(b.margin).toBeGreaterThan(6)
  })

  it('counts three of four: a word missed, or one extra heard', () => {
    const spotter = new SongSpotter()
    spotter.setSongs([AMAZING, OTHER], [AMAZING, OTHER])
    // "now" missed: "once was lost ... am found".
    spotter.hear(heard('once was lost am', 10), true)
    expect(spotter.best()?.inOrder).toBe(true)

    spotter.forget()
    // "Judah" heard in the middle of "that saved a wretch".
    spotter.hear(heard('saved Judah wretch like', 40), true)
    expect(spotter.best()?.inOrder).toBe(true)
  })
})
