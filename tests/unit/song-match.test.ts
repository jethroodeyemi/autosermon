/**
 * Following a choir through a playlist.
 *
 * Built on the four real sheets for September 6th, because the thing that makes
 * this hard is a property of those songs: many are not in English, several are
 * about the same subject in the same words, and the sheets repeat a chorus
 * verbatim. A matcher that works on invented lyrics proves nothing.
 *
 * What is simulated is the mishearing, since there is no recording of this
 * choir singing these songs. The corruptions are the ones a speech model
 * actually makes — vowels rewritten, a word split in two, a rare word replaced
 * by a common one that sounds like it.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ServiceItem } from '../../src/shared/types'
import { docxText } from '../../src/main/services/docs/docx-text'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { songbookFromText } from '../../src/main/services/docs/songbook'
import { SongEntry, SongIndex, lyricKeys, shouldFollow } from '../../src/main/services/director/songs'

const FIXTURES = join(__dirname, 'fixtures')
const bytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))

const sheet = (name: string): string =>
  name.endsWith('.pdf') ? pdfText(bytes(name)).text : docxText(bytes(name)).text

const library = (...names: string[]): ServiceItem[] =>
  names.flatMap((name) => songbookFromText(sheet(name), name, 2, []).items)

/** The text of a slide, as the operator would see it. */
const textOf = (item: ServiceItem, index: number): string =>
  item.slides[index].layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')

/**
 * What a speech model does to a lyric it has never been trained on.
 *
 * Deterministic so a failure can be reproduced: every third word loses its
 * vowels' identity, every fifth is split, and the rest come through.
 */
const mishear = (line: string): string =>
  line
    .split(/\s+/)
    .map((word, i) => {
      if (i % 3 === 0) return word.replace(/[aeiou]/gi, (v) => (/[aeiou]/.test(v) ? 'e' : v))
      if (i % 5 === 4 && word.length > 4) return `${word.slice(0, 2)} ${word.slice(2)}`
      return word
    })
    .join(' ')

describe('lyricKeys', () => {
  it('reduces a lyric to what survives a microphone', () => {
    // The two spellings a choir sheet and a transcript use for the same word.
    expect(lyricKeys('Halleluyah')).toEqual(lyricKeys('Hallelujah'))
    expect(lyricKeys('Jehovah Jireh')).toEqual(lyricKeys('Jehofa Jira'))
  })

  it('drops the words that identify nothing', () => {
    // A line of filler must not match every song equally well.
    expect(lyricKeys('and the of you we it')).toEqual([])
  })

  it('drops a sheet note but keeps the lyric', () => {
    expect(lyricKeys('Come and see what the Lord has done (4x)')).toEqual(
      lyricKeys('Come see what Lord has done')
    )
  })

  it('ignores the tone marks a transcript will never have', () => {
    expect(lyricKeys('Kò sóba bíre')).toEqual(lyricKeys('Ko soba bire'))
  })
})

describe('SongIndex', () => {
  const items = library('thanksgiving-first-service.pdf')
  const index = new SongIndex(items)

  it('indexes every song of the sheet', () => {
    expect(index.songs()).toHaveLength(items.length)
    expect(index.size).toBeGreaterThan(15)
  })

  it('finds the song from a line sung exactly', () => {
    for (const item of items) {
      const heard = textOf(item, 0)
      if (lyricKeys(heard).length < 3) continue
      const match = index.match(heard)
      expect(match, `nothing matched "${heard.slice(0, 40)}"`).toBeTruthy()
      expect(match!.itemId, `wrong song for "${heard.slice(0, 40)}"`).toBe(item.id)
    }
  })

  it('finds the song through a mishearing', () => {
    let found = 0
    let tried = 0
    for (const item of items) {
      for (let slide = 0; slide < item.slides.length; slide += 1) {
        const heard = mishear(textOf(item, slide))
        if (lyricKeys(heard).length < 3) continue
        tried += 1
        if (index.match(heard)?.itemId === item.id) found += 1
      }
    }
    expect(tried).toBeGreaterThan(10)
    // Not every mangled line is recoverable, and it does not need to be: a
    // song is sung for a minute and the follower gets many chances at it.
    expect(found / tried).toBeGreaterThan(0.75)
  })

  it('says nothing when nobody is singing anything on the list', () => {
    const preaching = 'Turn with me to the book of Romans chapter eight verse twenty eight'
    const match = index.match(preaching)
    expect(shouldFollow(match, false)).toBe(false)
  })

})

describe('the whole morning in one index', () => {
  /*
   * Every song of every sheet at once — which is what a service playlist
   * actually is, and a much harder problem than one sheet. Four sheets of
   * praise choruses share their vocabulary almost completely: "hallelujah",
   * "Jehovah", "the Lord has done", "reigns". What has to separate them is
   * word order and rarity, not subject matter.
   */
  const items = library(
    'thanksgiving-first-service.pdf',
    'praise-worship.docx',
    'songs-first-service.pdf',
    'thanksgiving-second-service.docx'
  )
  const index = new SongIndex(items)

  it('holds every song of the morning', () => {
    expect(items.length).toBeGreaterThan(25)
    expect(index.size).toBeGreaterThan(60)
  })

  it('sends each sung line to its own song', () => {
    let right = 0
    let tried = 0
    const wrong: string[] = []

    for (const item of items) {
      for (let slide = 0; slide < item.slides.length; slide += 1) {
        const heard = textOf(item, slide)
        if (lyricKeys(heard).length < 4) continue
        tried += 1
        const match = index.match(heard)
        if (match?.itemId === item.id) right += 1
        else wrong.push(`${item.name.slice(0, 28)} | ${heard.replace(/\n/g, ' / ').slice(0, 48)}`)
      }
    }

    expect(tried).toBeGreaterThan(50)
    // Some lines genuinely belong to two songs — sheets repeat a chorus across
    // songs, and no reading of those words can tell which one is being sung.
    expect(right / tried, `missed:\n${wrong.slice(0, 10).join('\n')}`).toBeGreaterThan(0.85)
  })

  it('follows a repeated chorus line once the song is established', () => {
    /*
     * Most of what a choir sings is a repeated line.
     *
     * "Hallelujah oh my soul will sing" is printed three times in its own
     * song, so it scores identically on three slides; the question worth
     * asking is whether it could be a *different song*, which is what the
     * margin measures, and it cannot.
     *
     * It will not, on its own, *enter* the song: stripped of filler it is two
     * consecutive pairs, and two pairs at full confidence is exactly the
     * profile of the false matches measured over a real service — worship of
     * a song that was not on the sheet scored a hundred on one pair. Once the
     * song is established, one pair is enough to move between its slides.
     */
    const repeated = 'Hallelujah oh my soul will sing'
    const match = index.match(repeated)
    expect(match, 'a repeated chorus line matched nothing').toBeTruthy()
    expect(shouldFollow(match, true), 'a repeated chorus line was not followed').toBe(true)
  })

  it('acts on a single sung line, not just a whole slide', () => {
    // What arrives is a few seconds of singing, which is often one line.
    let acted = 0
    let tried = 0
    for (const item of items) {
      for (const slide of item.slides) {
        for (const line of textOf(item, item.slides.indexOf(slide)).split('\n')) {
          if (lyricKeys(line).length < 4) continue
          tried += 1
          if (shouldFollow(index.match(line), true)) acted += 1
        }
      }
    }
    expect(tried).toBeGreaterThan(40)
    expect(acted / tried, 'most single lines were ignored').toBeGreaterThan(0.6)
  })

  it('stays silent through a sermon', () => {
    /*
     * One line at a time, which is what `shouldFollow` judges. Whether a song
     * reaches the screens also takes several lines agreeing — see `SongEntry`
     * — so a single preached sentence scoring well here is not a slide.
     */
    const preaching = [
      'Turn with me to the book of Romans chapter eight verse twenty eight',
      'And we know that all things work together for good to them that love God',
      'Father we thank you this morning for what you have done in our lives',
      'Please be seated and open your bibles with me this morning',
      'The offering baskets are coming round now so please have your envelopes ready'
    ]
    const entry = new SongEntry()
    let at = 0
    for (const line of preaching) {
      const match = index.match(line)
      at += 20_000
      if (!match || !shouldFollow(match, false)) continue
      expect(
        entry.observe(match.itemId, at, true, match.pairs),
        `a sermon put a song up on "${line.slice(0, 40)}"`
      ).toBe(false)
    }
  })
})

describe('following through a song', () => {
  const items = library('thanksgiving-first-service.pdf')
  const index = new SongIndex(items)
  const song = items.find((i) => i.slides.length >= 4)!

  it('moves forward as the lines are sung', () => {
    let at = { itemId: song.id, slideIndex: 0 }
    const reached: number[] = []
    for (let slide = 1; slide < song.slides.length; slide += 1) {
      const match = index.match(textOf(song, slide), at)
      if (match && shouldFollow(match, match.itemId === at.itemId)) {
        at = { itemId: match.itemId, slideIndex: match.slideIndex }
        reached.push(match.slideIndex)
      }
    }
    // It ends up at the end, having gone forwards.
    expect(at.itemId).toBe(song.id)
    expect(reached.length).toBeGreaterThan(0)
    expect(at.slideIndex).toBeGreaterThan(0)
  })

  it('prefers where it already is when a line fits two places equally', () => {
    // A repeated line: the same words appear on more than one slide.
    const repeated = items
      .flatMap((item) =>
        item.slides.map((_, slideIndex) => ({ item, slideIndex, text: textOf(item, slideIndex) }))
      )
      .filter((a, _, all) => all.filter((b) => b.text === a.text).length > 1)

    if (!repeated.length) return
    const { item, text } = repeated[0]
    const last = item.slides.length - 1
    const match = index.match(text, { itemId: item.id, slideIndex: last })
    // Staying in the song beats jumping to another one that shares the words.
    expect(match?.itemId).toBe(item.id)
  })
})

/*
 * The same score means different things depending on whether anybody is
 * singing.
 *
 * Measured on a recorded service: "Please be seated and open your bibles with
 * me this morning" scores 72 against these sheets — higher than the choir's own
 * "I come before you today, there's just one thing that I want", which scores
 * 48. No reading of the words separates them. What separates them is that one
 * was sung, which the voice gate knows before any word exists.
 */
describe('what the gate is for', () => {
  const items = library(
    'thanksgiving-first-service.pdf',
    'praise-worship.docx',
    'songs-first-service.pdf',
    'thanksgiving-second-service.docx'
  )
  const index = new SongIndex(items)

  it('will not enter a song off a spoken line, however well it scores', () => {
    /*
     * "Please be seated and open your bibles with me this morning" scores 72
     * against these sheets — higher than the choir's own line. One sentence
     * scoring well is exactly the case that cannot be settled by reading the
     * sentence harder, so what stops it is that the next lines of a sermon do
     * not agree with it about which song is being sung.
     */
    const spoken = 'Please be seated and open your bibles with me this morning'
    const match = index.match(spoken)
    expect(match!.confidence, 'the premise of this test has changed').toBeGreaterThan(45)

    const entry = new SongEntry()
    expect(
      entry.observe(match!.itemId, 1000, true, match!.pairs),
      'one spoken line put a song on the screens'
    ).toBe(false)
  })

  it('takes agreeing lines and one strong one to enter a song', () => {
    /*
     * Where the bar actually sits, and why it moved twice.
     *
     * It was three consecutive word pairs in a single line, set on a service
     * where the congregation sang songs the church had not loaded — so every
     * match was wrong by construction and that sample could only argue for a
     * higher bar. Measured on a service whose songs *were* loaded, three pairs
     * in one line threw almost all of them away: one slide went up in an hour
     * and a half.
     *
     * It then became three agreeing lines of any strength, which over ten
     * recorded services found 28 of 119 songs. Two kinds of evidence together
     * do better than either alone: two agreeing lines, one of which carries
     * `AGREE_PAIRS` word pairs, finds 33 and still shows nothing at all to the
     * congregation singing off the sheet — which two agreeing lines on their
     * own did not.
     */
    const weak = { itemId: 'x', slideIndex: 0, confidence: 100, margin: 48, pairs: 1 }
    expect(shouldFollow(weak, false, true), 'a good line should pass the per-line bar').toBe(true)

    // Agreement alone is not enough: no line here carries the pairs.
    const thin = new SongEntry()
    expect(thin.observe('x', 1000, true, 1), 'one weak line put a song on the screens').toBe(false)
    expect(thin.observe('x', 2000, true, 1), 'two weak lines put a song on the screens').toBe(false)
    expect(thin.observe('x', 3000, true, 1), 'three weak lines put a song on the screens').toBe(false)

    // Nor is one strong line: a coincidence can be strong for a moment.
    const alone = new SongEntry()
    expect(alone.observe('x', 1000, true, 4), 'one strong line put a song on the screens').toBe(false)

    // Both together, and the run is a song.
    const entry = new SongEntry()
    expect(entry.observe('x', 1000, true, 1), 'one line put a song on the screens').toBe(false)
    expect(entry.observe('x', 2000, true, 3), 'two agreeing lines with a strong one did not').toBe(true)

    // A line pointing somewhere else starts the count again, even a weak one:
    // it is evidence against the run, not an absence of evidence.
    const other = new SongEntry()
    expect(other.observe('x', 1000, true, 3)).toBe(false)
    expect(other.observe('y', 2000, false, 3)).toBe(false)
    expect(other.observe('x', 3000, true, 3), 'a wandering match should not accumulate').toBe(false)

    // And agreement that straggles over more than a song is not agreement.
    const slow = new SongEntry()
    expect(slow.observe('x', 0, true, 3)).toBe(false)
    expect(slow.observe('x', 200_000, true, 3), 'lines three minutes apart were counted together').toBe(false)
  })
})
