/**
 * A verse named a few words after its chapter goes up from the words as they
 * arrive, not only once they settle.
 *
 * On 8 Dec 2026 (verse audit of 14 services) the unsettled words held "Matthew
 * twenty seven, and I think verse forty three it says" three seconds before
 * they settled, and "Luke chapter eighteen the Bible is speaking from verse
 * eleven" four. The settled path reads a verse named after its chapter (see
 * verseLaterInLine); the unsettled path raised only where a colon came of the
 * words, so these waited for the settled pass and were late.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines, raised } from './detector-harness'

const unsettled = (steps: Array<[number, string]>): Array<{ ref: string; at: number; settled: boolean | undefined }> => {
  let now = 0
  return detectionsOf((d, wait) => {
    for (const [at, words] of steps) {
      if (at > now) wait(at - now)
      now = at
      d.onProvisionalLine(words)
    }
  }).map((d) => ({ ref: d.ref, at: Date.now(), settled: d.settled }))
}

describe('a verse named a few words after its chapter', () => {
  it('goes up from the unsettled words, once its number is whole', () => {
    const found = detectionsOf(
      lines([
        [0, 'the chief priest also mocked him with the same question. Matthew twenty seven, and I think verse forty'],
        [600, 'the chief priest also mocked him with the same question. Matthew twenty seven, and I think verse forty three'],
        [1100, 'the chief priest also mocked him with the same question. Matthew twenty seven, and I think verse forty three it says']
      ])
    )
    // Not 27:40: "forty" at the end of the words is the front of "forty three".
    expect(found.map((d) => d.ref)).toEqual(['Matthew 27:43'])
    expect(found[0]?.settled).toBe(false)
  })

  it('belongs to the chapter it follows, not the one corrected away', () => {
    const found = detectionsOf(
      lines([
        [0, 'Chapter eighteen. In Matthew chapter eighteen, sorry, Luke chapter eighteen the Bible is speaking from verse eleven'],
        [600, 'Chapter eighteen. In Matthew chapter eighteen, sorry, Luke chapter eighteen the Bible is speaking from verse eleven that two']
      ])
    )
    expect(found.map((d) => d.ref)).toEqual(['Luke 18:11'])
  })

  // A verse at a time (the default): the first verse as soon as it is whole, the range when its end is said, with
  // the same verse on the screens (verse-range-start-goes-up.test.ts has the passage shown whole, which still waits).
  it('puts the first verse of a range up at once, and the range when its end is said', () => {
    const found = detectionsOf(
      lines([
        [0, 'The people of the Lord. 2 Kings. Chapter seven I will read from verses one'],
        [500, 'The people of the Lord. 2 Kings. Chapter seven I will read from verses one to six'],
        [1000, "The people of the Lord. 2 Kings. Chapter seven I will read from verses one to six and I'll read"]
      ])
    )
    expect(found.map((d) => d.ref)).toEqual(['2 Kings 7:1', '2 Kings 7:1-6'])
  })

  it('belongs to the chapter said again just before it', () => {
    // 2 Kings 4:8-37 with its chapter misheard as 1 (a chapter of 18 verses), once the range is whole.
    expect(
      unsettled([
        [0, 'There is another woman. In the book of 2 Kings, chapter 1. Four from verse eight to thirty'],
        [600, 'There is another woman. In the book of 2 Kings, chapter 1. Four from verse eight to thirty seven'],
        [1100, "There is another woman. In the book of 2 Kings, chapter 1. Four from verse eight to thirty seven. She's called"]
      ]).map((d) => d.ref)
    ).toEqual(['2 Kings 4:8-37'])
    // Romans 12:2 heard "Romans 2. Twelve verse two".
    expect(
      unsettled([
        [0, 'Somebody By need to arise by transformation. Romans 2. Twelve'],
        [600, 'Somebody By need to arise by transformation. Romans 2. Twelve verse two']
      ]).map((d) => d.ref)
    ).toEqual(['Romans 12:2'])
  })

  /*
   * Verse 1 too, though a bare chapter reads as its first verse, and named by
   * its place however far after the chapter: "Ezekiel the 37th chapter … if
   * you can help us from the first verse quickly" (8 Dec) held the chapter for
   * the operator until the reading confirmed it, eight seconds after the
   * verse was asked for.
   */
  it('is verse 1 said outright, not the chapter held for the operator', () => {
    const A = 'The book of Ezekiel chapter 37 if you are the'
    const B = 'You are there up on with me.'
    const C = 'Ezekiel the 37th chapter'
    const found = detectionsOf(
      lines([
        [0, A, true],
        [3_300, `${A} ${B}`, true],
        [7_400, `${A} ${B} ${C}`, true],
        [11_000, `${C} And technical, if you can help us from the first verse`],
        [11_600, `${C} And technical, if you can help us from the first verse quickly`],
        [13_600, `${B} ${C} And technical, if you can help us from the first verse quickly.`, true]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.chapterOpening ? ' (opening)' : ''}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      'Ezekiel 37:1 (opening)',
      'Ezekiel 37:1 (unsettled)'
    ])
  })

  it('is verse 1 said outright in the unsettled words, a moment after the chapter was held', () => {
    const A = 'The book of Ezekiel chapter 37 if you are there with me.'
    const found = detectionsOf(
      lines([
        [0, A, true],
        [3_000, `${A} And technical, if you can help us from the first verse`]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.chapterOpening ? ' (opening)' : ''}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      'Ezekiel 37:1 (opening)',
      'Ezekiel 37:1 (unsettled)'
    ])
  })

  it('is not raised again when its reading confirms the chapter it was held as', () => {
    const A = 'The book of Ezekiel chapter 37 if you are there with me.'
    const B = 'And technical, if you can help us from the first verse quickly.'
    const read = 'The hand of the Lord was upon me and carried me out in the spirit of the Lord and set me down in the midst of the valley which was full of bones'
    expect(
      raised(
        lines([
          [0, A, true],
          [3_000, `${A} And technical, if you can help us from the first verse`],
          [5_000, `${A} ${B}`, true],
          [9_000, `${A} ${B} ${read}`, true]
        ])
      )
    ).toEqual(['Ezekiel 37:1 (opening)', 'Ezekiel 37:1'])
  })

  it('is verse 1 said outright in the settled words, a moment after the chapter was held', () => {
    const A = 'The book of Ezekiel chapter 37 if you are there with me.'
    const B = 'And technical, if you can help us from the first verse quickly.'
    expect(
      raised(
        lines([
          [0, A, true],
          [4_000, `${A} ${B}`, true]
        ])
      )
    ).toEqual(['Ezekiel 37:1 (opening)', 'Ezekiel 37:1'])
  })

  it('is verse 1 said outright at the end of the words, not a chapter waiting for its verse', () => {
    // As "Genesis 1 verse 1" is (see verse-one-named.test.ts): let go though another citation follows within the wait.
    expect(
      raised((d, wait) => {
        d.onFinalLine('Please turn to Ezekiel 37, we start at verse one.')
        wait(700)
        d.onFinalLine('Please turn to Exodus 20 verse 3.')
      })
    ).toEqual(['Ezekiel 37:1', 'Exodus 20:3'])
  })

  /*
   * On 8 Dec a paragraph ended on "Isaiah the 60th chapter." and the next
   * began "And the first verse"; the settled words heard "And the first was",
   * so Isaiah 60:1 went up a minute later, when the room sang "I will arise".
   */
  it('is verse 1 named by its place at the start of the next words, finishing a chapter left waiting', () => {
    const A = 'Now once I see spoken According to the scripture, Isaiah'
    const found = detectionsOf(
      lines([
        [0, A, true],
        [3_400, `${A} the 60th chapter.`, true],
        [4_740, 'the 60th chapter. And the first'],
        [5_240, 'the 60th chapter. And the first verse'],
        [6_140, `${A} the 60th chapter. And the first was.`, true]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.chapterOpening ? ' (opening)' : ''}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      'Isaiah 60:1 (unsettled)'
    ])
  })

  it('is not a verse said before the chapter', () => {
    expect(unsettled([[0, 'we finished at verse twelve last week, open your Bibles to John chapter six and']])).toEqual([])
  })
})
