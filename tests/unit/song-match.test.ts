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
        entry.observe(match.itemId, at, true, match.pairs, match.cover),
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
describe('half a minute of singing at a time', () => {
  /*
   * What the driver actually delivers.
   *
   * Not a line but a blob: over twelve recorded services the median heard line
   * carries forty-six words, which is three or four slides of a song. Read as
   * one thing it produces one slide, and the choir sings the other three to a
   * screen that has stopped moving.
   */
  const items = library('thanksgiving-first-service.pdf')
  const index = new SongIndex(items)
  const song = items.find((i) => i.slides.length >= 5)!

  it('reads a long line as the several slides it covers', () => {
    const heard = [0, 1, 2, 3].map((i) => textOf(song, i)).join(' ')
    const path = index.follow(heard, null)
    expect(path.length, 'four slides of singing came back as one decision').toBeGreaterThan(1)
    expect(path.every((p) => p.itemId === song.id)).toBe(true)
    // And it ends up where the singing ended, not where it started.
    expect(path[path.length - 1].slideIndex).toBeGreaterThan(path[0].slideIndex)
  })

  it('reports where the choir is now, not where the line began', () => {
    const heard = [0, 1, 2, 3].map((i) => textOf(song, i)).join(' ')
    const match = index.match(heard, null)!
    expect(match.itemId).toBe(song.id)
    /*
     * The line ends at now. Showing the slide that opened it puts up words the
     * choir finished singing half a minute ago, which is the difference
     * between following a set and trailing it.
     */
    expect(match.slideIndex).toBeGreaterThan(1)
  })

  it('keeps the best evidence in the line, not the last of it', () => {
    /*
     * A choir sings one clear line and three the recogniser mangles. The song
     * has been sung; reading only the final window throws that away and the
     * set reaches a blank screen.
     */
    const clear = textOf(song, 0)
    const heard = `${clear} ${'la la la '.repeat(6)}${textOf(song, 1)}`
    const match = index.match(heard, null)
    expect(match, 'a line containing a whole slide of the song matched nothing').not.toBeNull()
    expect(match!.itemId).toBe(song.id)
    expect(match!.pairs, 'the evidence of the clear line was lost').toBeGreaterThanOrEqual(2)
  })

  it('still reads a short line as one thing', () => {
    // Most of what the app hears outside a set is short, and nothing about it
    // should change.
    const path = index.follow(textOf(song, 0), null)
    expect(path.length).toBe(1)
  })
})

describe('leaving a song for another', () => {
  const items = library('thanksgiving-first-service.pdf', 'songs-first-service.pdf')
  const index = new SongIndex(items)

  it('counts only the evidence the song already up cannot explain', () => {
    const song = items.find((i) => i.slides.length >= 3)!
    const line = textOf(song, 1)
    /*
     * The same words, asked twice: once with nothing on the screens, once with
     * the song they came from already up. Nothing the song can account for is
     * evidence for leaving it.
     */
    const cold = index.match(line, null)!
    const warm = index.match(line, { itemId: song.id, slideIndex: 1 })!
    expect(cold.fresh, 'with nothing up, fresh is simply the word pairs').toBe(cold.pairs)
    expect(warm.fresh).toBeLessThanOrEqual(warm.pairs)
  })

  it('still enters a song the words genuinely name', () => {
    // A different song, sung after another: its own words are not words the
    // last one could explain, so it enters as it always did.
    const first = items.find((i) => i.slides.length >= 3)!
    const second = items.find((i) => i.id !== first.id && i.slides.length >= 3)!
    const match = index.match(textOf(second, 0), { itemId: first.id, slideIndex: 0 })
    expect(match, 'a whole slide of another song matched nothing').not.toBeNull()
    if (match?.itemId === second.id) {
      const entry = new SongEntry()
      expect(
        entry.observe(match.itemId, 1000, shouldFollow(match, false, true), match.fresh, match.cover),
        'a song sung in its own words could not take over from the last one'
      ).toBe(true)
    }
  })
})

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
      entry.observe(match!.itemId, 1000, true, match!.pairs, match!.cover),
      'one spoken line put a song on the screens'
    ).toBe(false)
  })

  it('takes three word pairs and enough of the line to enter a song', () => {
    /*
     * Two tests, because neither alone is safe.
     *
     * `pairs` counts consecutive word pairs shared with a slide, and it is an
     * absolute count: a forty-word sentence of preaching gets forty chances to
     * collide and a four-word sung line gets four. So it lets a long sentence
     * in — "I had only started the registration in June" reached three pairs
     * against a song called "You Get The Glory", covering almost none of
     * itself.
     *
     * `cover` is how much of the heard line is in the slide, which is a
     * proportion, so length works against a coincidence instead of for it. The
     * scoring loop already counted it and threw it away.
     *
     * Measured over twelve recorded services:
     *
     *   pairs >= 3                127 of 269 songs   10 at the wrong time
     *   pairs >= 3, cover >= 0.2  126 of 269          5
     *   pairs >= 2, cover >= 0.2  142 of 269          9, but songs during the
     *                                                 sermon and one claimed
     *                                                 for worship never loaded
     *
     * Two pairs finds fifteen more and is not taken: a congregation reading
     * the wrong words is worse than reading none, and cover cannot save it —
     * "Oh glorious God, we praise Your name" covers three quarters of a slide
     * nobody sang from.
     */
    const weak = { itemId: 'x', slideIndex: 0, confidence: 100, margin: 48, pairs: 1, cover: 1 }
    expect(shouldFollow(weak, false, true), 'a good line should pass the per-line bar').toBe(true)

    const entry = new SongEntry()
    expect(entry.observe('x', 1000, true, 3, 0.5), 'three pairs covering half the line did not enter').toBe(true)
    expect(entry.observe('x', 2000, true, 4, 1), 'a whole line of the song did not enter').toBe(true)

    // Enough of the line, but not enough of it in order.
    expect(entry.observe('x', 3000, true, 2, 1), 'two pairs entered a song').toBe(false)
    // In order, but almost none of the line: the long sermon sentence.
    expect(entry.observe('x', 4000, true, 3, 0.13), 'a sermon sentence entered a song').toBe(false)
    // And nothing the per-line bar already refused.
    expect(entry.observe('x', 5000, false, 4, 1), 'a line below the per-line bar entered').toBe(false)
  })
})
