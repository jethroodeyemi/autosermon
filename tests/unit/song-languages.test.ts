/**
 * Songs in the languages other than English: the words of a slide that are
 * worth following, and the slide named at the end of what was heard.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'
import { lyricKeys, shouldFollow, SongIndex, type SongPosition } from '../../src/main/services/director/songs'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { EVERY_LANGUAGE } from '../e2e/fixtures/every-language'

const song = (slides: string[]): ServiceItem =>
  ({ id: 'song', kind: 'song', name: 'song', slides: slides.map((text) => textSlide(text)), arrangement: null }) as unknown as ServiceItem

afterEach(() => setHeardLanguage('en'))

describe('a song in each language', () => {
  for (const l of EVERY_LANGUAGE) {
    it(`${l.name}: every slide has words to follow it by, and is named as its last line is sung`, () => {
      setHeardLanguage(l.code)
      for (const slide of l.song) expect(lyricKeys(slide).length, slide).toBeGreaterThanOrEqual(4)
      const index = new SongIndex([song(l.song)])
      let at: SongPosition | null = null
      let heard = ''
      l.song.forEach((slide, n) => {
        heard = `${heard} ${slide.replace('\n', ' ')}.`
        const match = index.match(heard, at)
        expect(shouldFollow(match, at !== null)).toBe(true)
        expect(match!.slideIndex, slide).toBe(n)
        at = { itemId: 'song', slideIndex: n }
      })
    })
  }
})

describe('the slide at the end of what was heard', () => {
  // Four words and six: read together they are one window over both slides.
  const short = song(['morning mercy river mountain', 'sunrise singing nations gather wonder kingdom'])
  const heard = 'morning mercy river mountain sunrise singing nations gather wonder kingdom'
  const named = (text: string): number => new SongIndex([short]).match(text, { itemId: 'song', slideIndex: 0 })!.slideIndex

  it('is the one its last words are on, where words are not heard with their times', () => {
    setHeardLanguage('ko')
    expect(named(heard)).toBe(1)
    // One word of the next slide is not the next slide.
    expect(named('morning mercy river mountain sunrise')).toBe(0)
  })

  it('stays the first of the two in English, which is followed word by word', () => {
    setHeardLanguage('en')
    expect(named(heard)).toBe(0)
  })
})

describe('Japanese lyrics', () => {
  it('are followed by their hiragana words, but not by the ones in every sentence', () => {
    setHeardLanguage('ja')
    expect(lyricKeys('あなたはすばらしい かたです')).toEqual(['スバラシイ'])
    expect(lyricKeys('いつまでも あなたをほめたたえます')).toEqual(['ホメタタエ'])
    expect(lyricKeys('めぐみのあめを ふらせてください')).toEqual(['メグミ', 'フラセテ'])
    expect(lyricKeys('だから わたしは あなたと ともに')).toEqual([])
    // Written in either kana, one word.
    expect(lyricKeys('すばらしい')).toEqual(lyricKeys('スバラシイ'))
  })
})

describe('Vietnamese lyrics', () => {
  it('keep the vowels that tell one syllable from another', () => {
    setHeardLanguage('vi')
    expect(new Set(lyricKeys('ban bên bốn bún')).size).toBe(4)
    expect(lyricKeys('đi và đến')).toEqual([])
  })
})
