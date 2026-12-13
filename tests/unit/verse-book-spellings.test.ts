/**
 * A book written the way the recogniser spells a name it knows.
 *
 * On 8 Dec 2026 (verse audit) a preacher gave a list of foundation texts, and
 * "Zachariah. Four verse seven" reached no book: Zechariah 4:7 never went up,
 * from the unsettled words or the settled ones.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines } from './detector-harness'

describe('a book spelled as a name', () => {
  it('reads "Zachariah" as Zechariah, from the unsettled words', () => {
    const P = "I'll be going to Mark 11, 23 to 24, Zachariah."
    const found = detectionsOf(
      lines([
        [0, P, true],
        [1_300, `${P} Four`],
        [1_800, `${P} Four verse seven`],
        [2_900, `${P} Four verse seven Zaia`],
        [5_000, `${P} 4 verse 7 Isaiah 40 verse 3`, true]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      'Mark 11:23-24',
      'Zechariah 4:7 (unsettled)',
      'Isaiah 40:3'
    ])
  })

  /*
   * 28 Jun (verse audit, 8 Dec night): "1st Corinthians chapter 9 verse 20."
   * settled, and "Twenty four to twenty seven" came next. Read as "1 Corinthians",
   * the tens cut off at the stop joins its verse (see verseCutAtTheStop); as
   * "1st Corinthians" it did not, and 9:20 stayed up through the reading.
   */
  it('reads "1st Corinthians" as 1 Corinthians in every rewrite', () => {
    const P = 'and our text is taken from Hebrews chapter 4 verse 16. and 1st Corinthians chapter 9 verse 20.'
    const found = detectionsOf(
      lines([
        [0, P, true],
        [700, `${P} Twenty`],
        [1_300, `${P} Twenty four`],
        [6_900, `${P} 24 to 27. And we will read it together.`, true]
      ])
    )
    // Not 9:20: the settled words ended on it, and it waited for the words after it (verse-settled-tail.test.ts).
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      'Hebrews 4:16',
      '1 Corinthians 9:24 (unsettled)',
      '1 Corinthians 9:24-27'
    ])
  })
})
