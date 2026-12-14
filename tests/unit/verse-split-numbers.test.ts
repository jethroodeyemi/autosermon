/**
 * Numbers the recogniser split or misheard between the unsettled words and
 * the settled ones, off the verse audit of 8 Dec 2026 (14 recorded services).
 *
 * "Job 3:20. | Twenty five" and "verse 2. |
 * Twelve and | 13." cut a verse at a full stop: Job 3:20 stood five seconds
 * and Leviticus 6:2 two minutes. "Isaiah sixty verse one" settled as "Isaiah
 * 16, verse 1", and "Genesis forty nine verse twenty five" was followed by
 * "Twenty nine, twenty five to twenty six": the right verse was replaced.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines, raised } from './detector-harness'

describe('a verse cut at a full stop', () => {
  it('reads "Job 3:20. Twenty five" as Job 3:25 from the unsettled words', () => {
    const found = detectionsOf((d, wait) => {
      d.onFinalLine('We will look at that in a moment. Job 3:20.')
      wait(500)
      d.onProvisionalLine('We will look at that in a moment. Job 3:20. Twenty')
      wait(500)
      d.onProvisionalLine('We will look at that in a moment. Job 3:20. Twenty five')
      wait(500)
      d.onProvisionalLine('We will look at that in a moment. Job 3:20. Twenty five Job')
    })
    // Not 3:20 first: the settled words ended on it, and it waited for the words after it (verse-settled-tail.test.ts).
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual(['Job 3:25 (unsettled)'])
  })

  it('reads "verse 2. Twelve and Thirteen" as 6:12-13', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('So the text is Leviticus chapter 6, verse 2.')
      wait(500)
      d.onProvisionalLine('So the text is Leviticus chapter 6, verse 2. Twelve')
      wait(600)
      d.onProvisionalLine('So the text is Leviticus chapter 6, verse 2. Twelve and Thirteen')
      wait(600)
      d.onProvisionalLine('So the text is Leviticus chapter 6, verse 2. Twelve and Thirteen Leviticus chapter six asks')
    })
    // 6:12 as soon as "Twelve" is heard, and the range when "and Thirteen" follows it; 6:2 never, held for the words after it.
    expect(found).toEqual(['Leviticus 6:12', 'Leviticus 6:12-13'])
  })

  it('leaves a number that counts something, or is no part of the verse', () => {
    expect(raised(lines([[0, 'Matthew 6:3. Thirteen people came to the meeting that night.', true]]))).toEqual(['Matthew 6:3'])
    expect(raised(lines([[0, 'John 3:16. Seventeen years ago I heard it preached.', true]]))).toEqual(['John 3:16'])
  })
})

describe('a verse of tens and units after a chapter in words', () => {
  /*
   * "Mark eleven twenty three says" is Mark 11:23 (8 Dec verse audit): it went
   * up only once the settled words wrote "Mark 11:23", three seconds after it
   * was said. "Mark" is an everyday word, so the number pass leaves the words
   * alone, and the run read as chapter "eleven twenty" and verse "three" — and
   * a tens before a units word is one number ("Jeremiah, thirty three").
   */
  it('reads "Mark eleven twenty three says" as 11:23 from the unsettled words', () => {
    const found = detectionsOf(
      lines([
        [0, 'What is Your mountain church Mark eleven twenty'],
        [500, 'What is Your mountain church Mark eleven twenty three'],
        [1100, 'What is Your mountain church Mark eleven twenty three says']
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual(['Mark 11:23 (unsettled)'])
  })

  it('still reads "Jeremiah, thirty three" as the chapter', () => {
    expect(raised(lines([[0, 'the word of the Lord in Jeremiah, thirty three and he said']]))).toEqual([])
  })

  /*
   * s12 (13 Dec): "James one twenty two twenty three to twenty five" was cut
   * inside "twenty three", and nothing went up from the unsettled words;
   * James 1:22 waited 1.4 s for the settled ones to write the digits.
   */
  it('reads "James one twenty two twenty three to twenty five" as 1:22 from the unsettled words', () => {
    const said = 'Look at what the apostle wrote in James one twenty two'
    const found = detectionsOf(
      lines([
        [0, said],
        [500, `${said} twenty three`],
        [1_000, `${said} twenty three to`],
        [1_500, `${said} twenty three to twenty five`]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)[0]).toBe('James 1:22 (unsettled)')
    // And "Genesis one twenty six twenty seven" is 1:26 and 27.
    expect(raised(lines([[0, 'In Genesis one twenty six twenty seven it says', true]]))[0]).toBe('Genesis 1:26')
  })
})

describe('a chapter the book does not have', () => {
  it('reads "Matthew 40 Verse thirty" as 14:30, a teen heard as its tens', () => {
    const P = 'You see, church. one of the texts in Matthew 40'
    const found = detectionsOf(
      lines([
        [0, P, true],
        [2_300, `${P} Verse thir`],
        [2_800, `${P} Verse thirty says that`],
        [7_400, `${P} Fourteen verse thirty says that, and before that, it said that Jesus called.`, true]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual(['Matthew 14:30 (unsettled)'])
  })

  it('leaves a tens the book has, and one whose teen it has not', () => {
    // Isaiah has 66 chapters; Ruth 4, so no teen for "Ruth 30".
    expect(raised(lines([[0, 'Isaiah 40:31 they shall mount up with wings as eagles', true]]))).toEqual(['Isaiah 40:31'])
    expect(raised(lines([[0, 'Ruth 30:1 and then we prayed', true]]))).toEqual([])
  })
})

describe('the chapter heard first', () => {
  it('keeps Isaiah 60:1 when the settled words write "Isaiah 16, verse 1"', () => {
    const found = raised((d, wait) => {
      d.onProvisionalLine('Isaiah sixty verse one arise shine')
      wait(1_000)
      d.onFinalLine('Isaiah 16, verse 1. Arise, shine, for your light has come.')
    })
    expect(found).toEqual(['Isaiah 60:1'])
  })

  it('keeps Genesis 49 when "Twenty nine, twenty five to twenty six" follows "forty nine verse twenty five"', () => {
    const said = 'To exceed is translate is transcessors. Look at that Genesis forty nine verse twenty five'
    const found = raised(
      lines([
        [0, said],
        [1_100, `${said} Twenty nine`],
        [1_600, `${said} Twenty nine, twenty five to twent`],
        [2_200, `${said} Twenty nine, twenty five to twenty six`],
        [2_800, `${said} Twenty nine, twenty five to twenty six, it says the blessings of thy father`]
      ])
    )
    expect(found).toEqual(['Genesis 49:25', 'Genesis 49:25-26'])
  })

  it('takes the new chapter when the speaker puts it right', () => {
    const found = raised(
      lines([
        [0, 'Isaiah sixteen verse one and'],
        [1_500, 'Isaiah sixteen verse one and sorry, Isaiah sixty verse one arise']
      ])
    )
    expect(found).toEqual(['Isaiah 16:1', 'Isaiah 60:1'])
  })

  it('takes it for another verse, or after twenty seconds', () => {
    expect(
      raised(
        lines([
          [0, 'Isaiah sixty verse one arise shine'],
          [1_000, 'Isaiah 16, verse 5. And in mercy shall the throne be established.', true]
        ])
      )
    ).toEqual(['Isaiah 60:1', 'Isaiah 16:5'])
    expect(
      raised(
        lines([
          [0, 'Isaiah sixty verse one arise shine'],
          [30_000, 'Now turn to Isaiah 16, verse 1. Send ye the lamb to the ruler of the land.', true]
        ])
      )
    ).toEqual(['Isaiah 60:1', 'Isaiah 16:1'])
  })
})
