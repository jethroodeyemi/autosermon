/**
 * The verse a line gave and the detector threw away.
 *
 * Every reference in two recorded services — a Bible study and a Sunday
 * service — was classified against what the recogniser actually heard, and
 * these are the lines where the book and the chapter were understood and the
 * verse was not. None of them failed quietly: the chapter still parsed, so the
 * congregation got the top of it instead of the passage that was read.
 *
 * Driven through the detector rather than the rewrites, because what went
 * wrong is which rewrite reaches the parse and in what order.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { BibleDocument, Verse, VerseRef } from '../../src/shared/types'
import { bookByIndex, findBook, verseCount } from '../../src/main/services/bible/books'
import { parseReferences } from '../../src/main/services/bible/parser'
import { createDetector, normaliseForDetection } from '../../src/main/services/transcription/detect'

let text: Map<string, string>

beforeAll(() => {
  const kjv = JSON.parse(
    readFileSync(resolve(__dirname, '../../resources/bibles/KJV.json'), 'utf8')
  ) as BibleDocument
  text = new Map(kjv.verses.map((v) => [`${v.b}|${v.c}|${v.v}`, v.t]))
})

/** The KJV, read the way the real BibleStore reads it. */
const versesFor = (translation: string, ref: VerseRef): Verse[] => {
  const book = bookByIndex(ref.bookIndex ?? 0) ?? findBook(ref.book)
  if (!book || ref.chapter < 1 || ref.chapter > book.chapters) return []
  const first = Math.max(1, ref.verse ?? 1)
  const last = Math.min(ref.endVerse ?? first, verseCount(book.index, ref.chapter))
  const out: Verse[] = []
  for (let verse = first; verse <= last; verse += 1) {
    const found = text.get(`${book.index}|${ref.chapter}|${verse}`)
    if (found === undefined) continue
    out.push({
      ref: `${book.name} ${ref.chapter}:${verse}`,
      bookIndex: book.index,
      book: book.name,
      chapter: ref.chapter,
      verse,
      text: found,
      translation
    })
  }
  return out
}

const detected = (...lines: string[]): string[] => {
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 }
        }
      }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push(d.ref)
  )
  detector.reset()
  // A chapter near the end of a line waits for its verse; let every wait run out.
  vi.useFakeTimers()
  try {
    for (const line of lines) detector.onFinalLine(line)
    vi.advanceTimersByTime(10_000)
  } finally {
    vi.useRealTimers()
  }
  return found
}

describe('a full stop between the chapter and "from verse"', () => {
  /*
   * Verbatim from the Bible study. The speaker read Deuteronomy 6:6-9 and the
   * screens showed Deuteronomy 6:1 — the whole chapter, twenty-five verses in
   * place of four — because only "and" was allowed to stand between the
   * chapter and its verse across a full stop.
   */
  const said =
    'about today. Deuteronomy chapter 6. from verse six to nine. ' +
    'The Bible said this commandment'

  it('reads the four verses that were asked for', () => {
    expect(detected(said)).toEqual(['Deuteronomy 6:6-9'])
  })

  it('does not join the end of a range to the verse the next sentence names', () => {
    // "to 18. Verse 17 says": joined from the 8 of 18, it was John 3:16-18:17, fifteen chapters.
    expect(normaliseForDetection('John 3 verse 16 to 18. Verse 17 says')).toContain('John 3:16-18.')
    expect(parseReferences(normaliseForDetection('John 3 verse 16 to 18. Verse 17 says'))).toMatchObject([{ chapter: 3, verse: 16, endVerse: 18 }])
    expect(parseReferences(normaliseForDetection('John 3 verse 16 to 18. Verse 17 says'))[0]).not.toHaveProperty('endChapter')
    // A chapter and its verse across the full stop still join.
    expect(normaliseForDetection('Psalm 18. Verse 44')).toContain('18:44')
  })
})

describe('a verse named later in the same line as its book and chapter', () => {
  /*
   * Both verbatim from the Sunday service, and the one case neither path
   * covered: the parser wants the chapter and the verse next to each other,
   * and the carried-verse path refuses any line that names a book of its own.
   * John 6 went up at its first verse while the preacher read 53.
   */
  it.each([
    "John chapter 6, I'm reading it. I'm reading from verse 53.",
    "John 6 I'm reading from verse 53. And Jesus said unto them"
  ])('finds the verse in %s', (said) => {
    expect(detected(said)).toEqual(['John 6:53'])
  })

  it('will not choose between two books named in one line', () => {
    // Nothing says which of them the loose verse belongs to, so both stand as
    // the chapters they are.
    expect(detected('Genesis 1 and John 6, we are reading from verse 53 today')).toEqual([
      'Genesis 1:1',
      'John 6:1'
    ])
  })

  it('will not place a verse the chapter does not have', () => {
    // John 6 stops at 71.
    expect(detected('John chapter 6, I am reading from verse 300 of it')).toEqual(['John 6:1'])
  })

  it('will not take a verse the speaker had already finished with', () => {
    // Verse 12 belongs to the chapter he is leaving. Read off the whole line
    // it became John 6:12, which is the passage nobody asked for.
    expect(
      detected('we finished at verse 12 last week, open your Bibles to John chapter 6 now')
    ).toEqual(['John 6:1'])
  })
})

describe('a chapter whose book was misheard', () => {
  /*
   * Verbatim from the GPU run of s14. The settled words lost the book — "Some's
   * 23 verse 4", where the unsettled words a second earlier had "Psalms 23
   * verse 4" — and the verse was carried onto Mark 10, the chapter last named,
   * so Mark 10:4 went up while the congregation read Psalm 23.
   */
  const mark = 'bring it to him and he shall move it whatever it may be mark 1027 Jesus says'

  it('carries nothing when the speaker gave a chapter of their own', () => {
    expect(detected(mark, "David said Some's 23 verse 4.")).toEqual(['Mark 10:27'])
  })

  /*
   * From s12: "One One Nine verse 11" is Psalm 119 with the book left out, and
   * a number the reader leaves in words. Carried, it put up Deuteronomy 6:11.
   * It settled in two pieces, so the number can be in the words before.
   */
  it('carries nothing when the chapter was given in words', () => {
    expect(detected(mark, 'Someone want One One Nine verse 11 said, I have hidden your word')).toEqual(['Mark 10:27'])
    const before = `${mark} the word of God. Someone want One One Nine`
    expect(detected(before, `${before} verse 11 said, I have hidden your word`)).toEqual(['Mark 10:27'])
  })

  it('still carries a verse given on its own', () => {
    expect(detected(mark, 'and now look at verse 4 of that chapter')).toEqual(['Mark 10:27', 'Mark 10:4'])
    expect(detected(mark, 'we read verse 4, verse 5 and on')).toEqual(['Mark 10:27', 'Mark 10:4'])
  })
})

/** An unsettled line, then a settled one, through the same detector. */
const raisedAfter = (unsettled: string, settled: string): string[] => {
  const found: string[] = []
  const detector = createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: false, priorChunks: 1, threshold: 70, minWords: 6, maxWords: 24 }
        }
      }),
      services: { bible: { parse: parseReferences, verses: versesFor, semantic: undefined } }
    } as never,
    (d) => found.push(d.ref)
  )
  detector.reset()
  detector.onProvisionalLine(unsettled)
  detector.onFinalLine(settled)
  return found
}

describe('a chapter named after one of its verses went up', () => {
  /*
   * From the second GPU run of s14: the unsettled words raised Matthew 19:26,
   * and the settled words of the same stretch then named "Matthew 19" on its
   * own, which reads as the chapter's first verse, so Matthew 19:1 went up
   * over the verse the preacher was reading.
   */
  it('does not put the top of the chapter over the verse', () => {
    expect(
      raisedAfter(
        'in Matthew chapter 19 verse 26 Jesus said',
        'with men this is impossible, Jesus said in Matthew 19, but with God'
      )
    ).toEqual(['Matthew 19:26'])
  })

  it('still opens a chapter nobody has read from', () => {
    expect(detected('turn with me to Matthew 19 and let us read')).toEqual(['Matthew 19:1'])
  })
})

describe('a verse the chapter does not have', () => {
  /*
   * From both GPU runs of s14: the recogniser wrote "Psalms 107 107" as the
   * preacher turned to Psalm 107, the parser clamped verse 107 to the
   * chapter's last, and Psalm 107:43 went up while he read verse 29.
   */
  it('is not read as the last verse of the chapter', () => {
    expect(detected('call he will answer your prayers the book of Psalms 107 107')).not.toContain('Psalms 107:43')
  })

  it('leaves a verse the chapter has alone', () => {
    expect(detected('the book of Psalms 107 verse 29 says he calms the storm')).toEqual(['Psalms 107:29'])
  })

  it('keeps the last verse of a chapter when it was said', () => {
    // 2 Timothy 3 ends at 17. A first attempt at this rule took any "3:N" past
    // 17 in the paragraph for a verse past the end, and on the replay of s14 it
    // turned 2 Timothy 3:17 into the top of the chapter.
    expect(detected('as John 3:36 tells us, and 2 Timothy 3:17 says all scripture is given')).toContain(
      '2 Timothy 3:17'
    )
  })
})

describe('"versus", which is how the recogniser writes "verses"', () => {
  it('reads it as the cue it is', () => {
    expect(detected('Isaiah 49 versus 11 the Lord says')).toEqual(['Isaiah 49:11'])
    expect(detected('Deuteronomy chapter 6 versus 6 to 9 he said')).toEqual(['Deuteronomy 6:6-9'])
  })

  it('does not make a reference on its own', () => {
    expect(detected('it was Nigeria versus Ghana that afternoon')).toEqual([])
  })

  /*
   * The line the spelling was found in, which is still not a detection.
   * "I saw" is Isaiah, and "saw" reduces to the two consonants `sf`, which is
   * shorter than the book repair will look at — so the numbers are read as a
   * chapter and a verse and there is no book in front of them.
   */
  it('reads the numbers of a line whose book is beyond repair', () => {
    expect(normaliseForDetection("Let's look at, I saw 49 versus 11")).toContain('49:11')
    expect(detected("Let's look at, I saw 49 versus 11 he said")).toEqual([])
  })
})

describe('a book nobody could read, and the verse read after it', () => {
  /*
   * Verbatim from 27 Sep. The preacher put Genesis 33:7 up, then corrected
   * himself to Deuteronomy 33:7, which arrived as "Ditalomita 3 verse 7" — the
   * book past repair and a digit of the chapter gone — and read it.
   */
  const genesis = '33 verse 7 on the screen. Genesis chapter 33, verse 7. I want to pray for you today. Genesis, amen. Amen.'
  const correction =
    'No, did not Ditalomita 3 verse 7 You say This he said to Judah, You have You have the tribe of Judah today. ' +
    'And these are the blessings. He says, Oh Lord, hear the voice of Judah.'
  const after =
    'I decree and I declare by the unction of the Holy Spirit. But the power that creates the heavens and the earth, ' +
    'as from today, heaven will hear your voice.'

  it('is named by the reading', () => {
    expect(detected(genesis, `${genesis} ${correction}`, `${genesis} ${correction} ${after}`)).toEqual([
      'Genesis 33:7',
      'Deuteronomy 33:7'
    ])
  })

  it('is named even when the numbers are the ones being corrected', () => {
    const whole = correction.replace('Ditalomita 3 verse 7', 'Ditalomita 33 verse 7')
    expect(detected(genesis, `${genesis} ${whole}`)).toEqual(['Genesis 33:7', 'Deuteronomy 33:7'])
  })

  it('is named once, however often the words are handed over', () => {
    expect(detected(genesis, `${genesis} ${correction}`, correction, `${correction} ${after}`)).toEqual([
      'Genesis 33:7',
      'Deuteronomy 33:7'
    ])
  })

  /*
   * "Corinthians" is not a book on its own — the number is — so a line that
   * split "1" from "Corinthians 2:12" looked like a book nobody could read,
   * and raised 1 Corinthians 2:12 over the 2:12-14 the preacher gave.
   */
  it('leaves a book read correctly to the reading of it', () => {
    const said = 'the book of 1 Corinthians chapter 2 verse 12 to 14 says now we have received, not the spirit of the world'
    const more = 'but the spirit which is of God; that we might know the things that are freely given to us of God'
    expect(detected(said, `${said} Corinthians 2:12 ${more}`)).toEqual(['1 Corinthians 2:12-14'])
  })

  it('names nothing when nothing read matches', () => {
    const unread = 'No, did not Ditalomita 3 verse 7 I want you to lift your hands and pray with me this morning.'
    expect(detected(genesis, `${genesis} ${unread}`, `${genesis} ${unread} ${after}`)).toEqual(['Genesis 33:7'])
  })

  it('names nothing from a word that sounds like no book', () => {
    const noBook = 'Wednesday 3 verse 7 he said to Judah, hear, Lord, the voice of Judah, and bring him unto his people.'
    expect(detected(noBook)).toEqual([])
  })
})
