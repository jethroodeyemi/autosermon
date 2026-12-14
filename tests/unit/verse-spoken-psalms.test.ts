/**
 * A psalm over a hundred, said the ways a psalm over a hundred is said.
 *
 * Off the verse audit of 8 Dec 2026 (14 recorded services):
 * - "Psalm one hundred twenty five" was read as Psalm 120:5, and went up for
 *   four seconds before 125:2: the number reader added the units to a round
 *   ten only under a hundred.
 * - "Psalm one fifteen verse one" and "Psalm one forty six verses seven to
 *   eight" were read as chapter 1 and a stray number, so nothing went up from
 *   the unsettled words; the verse arrived 4 and 8.5 s late, from the settled.
 * - "Psalm one three" went up as Psalm 1:3 half a second before "six" made it
 *   Psalm 136, and the settled words then wrote "Psalm 13:6", which stayed on
 *   the screens for two minutes.
 */
import { describe, expect, it } from 'vitest'
import { normaliseForDetection, normaliseNumberWords } from '../../src/main/services/transcription/detect'
import { lines, raised } from './detector-harness'

describe('a psalm over a hundred', () => {
  it('reads "one hundred twenty five" as 125', () => {
    expect(normaliseNumberWords('Psalm one hundred twenty five')).toBe('Psalm 125')
    expect(normaliseNumberWords('Psalm one hundred and nineteen')).toBe('Psalm 119')
    // A round hundred and ten is still followed by a separate number.
    expect(normaliseNumberWords('Psalm one hundred ten five')).toBe('Psalm 110 5')
  })

  it('does not put up Psalm 120:5 for "Psalm one hundred twenty five"', () => {
    const found = raised(
      lines([
        [0, 'Please can you help me with Psalm one hundred twenty five as this ones remain standing'],
        [3_000, 'Please can you help me with Psalm one hundred twenty five as this ones remain standing Psalm one twenty five I think'],
        [7_000, 'Please, can you help me with Psalm 125? As this ones remain standing, Psalm 125, I think, verse 2.', true]
      ])
    )
    expect(found).not.toContain('Psalms 120:5')
    expect(found).toContain('Psalms 125:2')
  })

  it('reads "Psalm one fifteen verse one" as Psalm 115:1 from the unsettled words', () => {
    const found = raised(lines([[0, 'Arise is going to be here Psalm one fifteen verse one Psalm one fifteen verse one says']]))
    expect(found).toEqual(['Psalms 115:1'])
  })

  it('reads "Psalm one forty six verses seven to eight" as Psalm 146:7-8', () => {
    const found = raised(
      lines([[0, 'In Psalm one forty six verses seven to eight psalm one forty six verses seven to eight, the Bible says the Lord loseth the prisoners']])
    )
    expect(found).toEqual(['Psalms 146:7-8'])
  })

  it('still reads Psalm 1 said as Psalm 1', () => {
    expect(raised(lines([[0, 'Psalm one verse three says he shall be like a tree planted', true]]))).toEqual(['Psalms 1:3'])
    expect(raised(lines([[0, 'Psalm one, verse five. Therefore the ungodly shall not stand', true]]))).toEqual(['Psalms 1:5'])
  })

  it('waits on "Psalm one three" for the rest of the number', () => {
    const found = raised(
      lines([
        [0, 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm one three'],
        [500, 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm one three six'],
        [1_100, 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm 13:6?', true]
      ])
    )
    expect(found).not.toContain('Psalms 1:3')
    expect(found).not.toContain('Psalms 13:6')
  })

  it('does not read the settled "Psalm 13:6" as 13:6 when the paragraph goes on', () => {
    const settled = 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm 13:6?'
    const found = raised(
      lines([
        [0, 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm one three'],
        [500, 'And if you have your Bible with you this morning, can I encourage you to turn to Psalm one three six'],
        [1_500, settled, true],
        [3_700, `${settled} Is the ninth`],
        [4_300, `${settled} Is the ninth month of the`]
      ])
    )
    expect(found).toEqual(['Psalms 136:1 (opening)'])
  })

  it('still puts up Psalm 1:3 when nothing follows it', () => {
    const found = raised(lines([[0, 'Turn with me to Psalm one three']]))
    expect(found).toEqual(['Psalms 1:3'])
  })

  it('still puts up Psalm 13:6 said as such', () => {
    const found = raised(
      lines([
        [0, 'turn to Psalm thirteen six'],
        [1_500, 'Turn to Psalm 13:6. I will sing unto the Lord.', true]
      ])
    )
    expect(found).toContain('Psalms 13:6')
  })

  /*
   * 9 Aug (verse audit, 8 Dec night): the unsettled words "Psalm one one four
   * particularly" were read as Psalm 1 said twice and verse 4, and Psalm 1:4
   * went up; the psalm was 114, and its verses came a sentence later.
   */
  it('reads "Psalm one one four" as Psalm 114, not Psalm 1:4', () => {
    expect(normaliseForDetection('But the Psalmist in Psalm one one four particularly began to talk', true)).toBe(
      'But the Psalmist in Psalm 114 particularly began to talk'
    )
    const said = 'And if you go further in that scripture, you begin to see all the things the Bible talks about. But the Psalmist in Psalm one one four particularly'
    const found = raised(
      lines([
        [0, said],
        [600, `${said} began to talk about this our God, the greatness of this our God, Psalm one one four, if you get home you`],
        [1_700, `${said} began to talk about this our God, the greatness of this our God, Psalm one one four, if you get home you can read verses one to eight. There is a`]
      ])
    )
    expect(found).not.toContain('Psalms 1:4')
    expect(found).toContain('Psalms 114:1-8')
    // "Philippians four four nineteen" is still the chapter said twice and its verse.
    expect(normaliseForDetection('Philippians four four nineteen says')).toBe('Philippians 4:19 says')
  })

  it('puts up a whole psalm asked for by its verses, and holds one named alone', () => {
    // All eight verses of Psalm 114, said, are a passage from its first verse; "Psalm 114" alone is the chapter.
    expect(raised(lines([[0, 'Psalm one one four verses one to eight. There is a']]))).toEqual(['Psalms 114:1-8'])
    expect(raised(lines([[0, 'Psalm twenty three verses one to six. There is a', true]]))).toEqual(['Psalms 23:1-6'])
    expect(raised(lines([[0, 'Psalm one one four. There is a', true]]))).toEqual(['Psalms 114:1 (opening)'])
    expect(raised(lines([[0, 'The book of Numbers thirteen to fourteen, we will not go through it', true]]))).toEqual(['Numbers 13:1 (opening)'])
  })

  it('reads "Psalms 1 121 verses 1 to 2" as Psalm 121:1-2, the chapter begun and said whole', () => {
    expect(normaliseForDetection("that's taken from Psalms 1 121 verses 1 to 2. And our first")).toBe("that's taken from Psalms 121:1-2. And our first")
    // A verse the first chapter has is still that verse, and a second number without the first's digits is left alone.
    expect(normaliseForDetection('Genesis 1 10 verses')).not.toContain('Genesis 10')
    expect(normaliseForDetection('Psalms 1 23 verses 1 to 2')).not.toContain('Psalms 23')
  })

  /*
   * 12 Apr (verse audit, 8 Dec night): "I love Deuteronomy chapter 2, 28, verse
   * 1 to 2" was the blessings of Deuteronomy 28, read straight after; read as
   * 2:28, "Verse 1 to 2" in the next paragraph was carried onto chapter 2 and
   * Deuteronomy 2:1-2 went up.
   */
  it('reads "chapter 2, 28, verse 1 to 2" as chapter 28, the first number begun and left', () => {
    expect(normaliseForDetection('I love Deuteronomy chapter 2, 28, verse 1 to 2.')).toBe('I love Deuteronomy 28:1-2.')
    expect(
      raised(
        lines([
          [0, "It's an expression of love. And of course, it leads to blessing and exhalation.", true],
          [4_000, "It's an expression of love. And of course, it leads to blessing and exhalation. I love Deuteronomy chapter 2, 28, verse 1 to 2.", true],
          [10_000, "It's an expression of love. And of course, it leads to blessing and exhalation. I love Deuteronomy chapter 2, 28, verse 1 to 2. Verse 1 to 2, we begin to read the blessings.", true]
        ])
      )
    ).toEqual(['Deuteronomy 28:1-2'])
    // A verse said with its own word is still that verse: "John chapter 1 verse 12, verse 13" is John 1:12.
    expect(normaliseForDetection('John chapter 1 verse 12, verse 13')).toContain('John 1:12')
  })

  /*
   * s12 (13 Dec): the unsettled words read "Psalm one one nine verse one" and
   * half a second later "verse one oh five". "Oh" was no number, so 119:1 went
   * up for four seconds before the settled words wrote 119:105.
   */
  it('reads the verses of Psalm 119 past a hundred, however they are said', () => {
    expect(normaliseForDetection('Turn with me to Psalm one one nine verse one oh five', true)).toBe('Turn with me to Psalm 119:105')
    expect(normaliseForDetection('Psalm one one nine verse one zero five says')).toBe('Psalm 119:105 says')
    expect(normaliseForDetection('Psalm one nineteen verse one o five says')).toBe('Psalm 119:105 says')
    expect(normaliseForDetection('Psalm 119 verse one sixty five says')).toBe('Psalm 119:165 says')
    expect(normaliseForDetection('Psalm one hundred and nineteen verse one seventy six says')).toBe('Psalm 119:176 says')
    // A psalm past a hundred said with "oh" too, and "oh" anywhere else left alone.
    expect(normaliseForDetection('Psalm one oh three verse one says')).toBe('Psalm 103:1 says')
    expect(normaliseNumberWords('verse one, oh how he loved them')).toBe('verse 1, oh how he loved them')
    expect(normaliseNumberWords('John chapter one oh what love')).toBe('John chapter 1 oh what love')
    // Only Psalm 119 has a verse 165: Psalm 23 has six.
    expect(normaliseForDetection('Psalm 23 verse one sixty five people')).not.toContain('23:165')
  })

  it('waits on "Psalm one one nine verse one" for the rest of the verse', () => {
    const said = 'Let us read together from Psalm one one nine verse one'
    const found = raised(
      lines([
        [0, said],
        [500, `${said} oh five`],
        [1_100, `${said} oh five, it says`],
        [3_000, 'Let us read together from Psalm 119:105, it says.', true]
      ])
    )
    expect(found).not.toContain('Psalms 119:1')
    expect(found).toContain('Psalms 119:105')
  })

  it('still puts up Psalm 119:1 when nothing follows it', () => {
    expect(raised(lines([[0, 'Let us read together from Psalm one one nine verse one']]))).toEqual(['Psalms 119:1'])
  })
})
