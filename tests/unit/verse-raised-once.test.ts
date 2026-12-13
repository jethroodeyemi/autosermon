/**
 * A verse already raised is not raised again, or replaced, by words that only
 * repeat it.
 *
 * The unsettled line is the whole paragraph so far, so a reference near its
 * start is read again on every update; and the settled words are the last
 * three paragraphs. Both came round to verses nobody had said again on 14 Jun
 * (verse audit, 8 Dec night). The lines are the service's, as the detector had
 * them.
 */
import { describe, expect, it } from 'vitest'
import { lines, raised } from './detector-harness'

const LOVE =
  'A love that reflects 1 John 4:18. No fear in love. I love that. My prayer for you: achieve every goal you set your heart to. May mercy surround you like a shield. May favor speak for you in every circumstance. May grace throw open impossible doors, long life and vibrant health over you in Jesus\' name. We are going to grow whole and grow.'

describe('a citation raised again', () => {
  /*
   * "A love that reflects 1 John 4:18. No fear in love" opened a long
   * paragraph; its unsettled words raised 4:18 again eighteen seconds on. That
   * started the reading after the citation over, from "and gray together baby
   * ... who love and serve the Lord ... with all of my love. If you know", and
   * that read as 1 John 4:8 ("God is love"), a digit away, which went up as
   * the verse the citation was a slip for.
   */
  it('keeps the reading that followed it the first time', () => {
    const got = raised(
      lines([
        [0, 'devotion to God, to me, and to our beautiful children. Love that reflect First John four eighteen'],
        [18_000, `devotion to God, to me, and to our beautiful children. ${LOVE}`, true],
        [18_600, `devotion to God, to me, and to our beautiful children. ${LOVE} Together bab`],
        [20_300, `${LOVE} and gray together baby until the very way`, true],
        [
          29_200,
          `${LOVE} and gray together baby until the very way Will fall off leaving a lasting legacy of generations who love and serve the Lord. Happy Father's Day with all of my love. If you know.`,
          true
        ]
      ])
    )
    expect(got).toContain('1 John 4:18')
    expect(got, 'the words long after the citation were read as a slip for it').not.toContain('1 John 4:8')
  })
})

describe('a verse named earlier in the paragraph', () => {
  /*
   * "In Genesis chapter 4, verse 4. Verse 2 to 7. Please follow me. And she
   * again bear his brother Abel Genesis chapter four" ended on a "four" that
   * was the chapter named again: 4:4 dropped out of what that update had
   * found, came back new with "two to seven", and went up over 4:2 being read.
   */
  it('is not raised again when the number at the end is another one', () => {
    const lead = 'Time is running fast. So the first place sacrifice was mentioned in the Bible, and that And that was Cain and Abel, their sacrifices before. the Lord.'
    const named = `${lead} In Genesis chapter 4, verse 4.`
    const got = raised(
      lines([
        [0, `${lead} In Genesis chap`],
        [500, `${lead} In Genesis chapter four`],
        [1_700, named, true],
        [2_200, `${named} Two to`],
        [2_800, `${named} Two to seven`],
        [3_900, `${named} Two to seven Follow`],
        [3_900, `${named} Verse 2 to 7. Please`, true],
        [3_900, `${named} Verse 2 to 7. Please Follow`],
        [4_400, `${named} Verse 2 to 7. Please Follow me`],
        [5_400, `${named} Verse 2 to 7. Please follow me.`, true],
        [6_100, `${named} Verse 2 to 7. Please follow me. And`],
        [6_700, `${named} Verse 2 to 7. Please follow me. And she again`],
        [7_200, `${named} Verse 2 to 7. Please follow me. And she again bear his brother`],
        [8_400, `${named} Verse 2 to 7. Please follow me. And she again bear his brother Abel Genesis`],
        [8_900, `${named} Verse 2 to 7. Please follow me. And she again bear his brother Abel Genesis chapter four`],
        [9_500, `${named} Verse 2 to 7. Please follow me. And she again bear his brother Abel Genesis chapter four two to seven`]
      ])
    )
    expect(got.slice(0, 2)).toEqual(['Genesis 4:4', 'Genesis 4:2-7'])
    expect(got.slice(2), 'the verse named before the passage came back').not.toContain('Genesis 4:4')
  })
})
