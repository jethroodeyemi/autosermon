/**
 * A chapter of the book in hand, named again by its number alone with its
 * verse, goes up as soon as the words say it — whether the chapter and the
 * verse came in one breath, across the cut between two paragraphs, or the
 * verse first ("verse two of twenty nine").
 *
 * On 8 Dec 2026 (verse audit) a preacher set 2 Chronicles 25 beside 2
 * Chronicles 29 and went between them by chapter alone. "The Bible says in
 * chapter 25." settled, and "Verse one he said" followed: 29:1-2 stayed up for
 * the seventeen seconds of Amaziah's verse. "Chapter Twenty Nine Verse Two"
 * went up only once it settled, and the screens refused it then as a repeat;
 * "If you look at the verse, Two of twenty nine" never went up at all.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines } from './detector-harness'

const P1 = "And look at four examples of men. Let's open our Bibles to Second Chronicles. The twenty-fifth chapter Second Chronicles the 25th chapter. Verse 1 and 2."
const P2 = "And we'll do a comparison of these with Second Chronicles 29. Verse 1 and 2, to look at the lives of two kings."

const raisedAfterTheTwoChapters = (steps: Array<[number, string, boolean?]>): Array<{ ref: string; settled: boolean | undefined }> =>
  detectionsOf(
    lines([
      [0, P1, true],
      [7_000, `${P1} ${P2}`, true],
      ...steps.map(([at, words, settled]): [number, string, boolean?] => [at + 20_000, words, settled])
    ])
  )
    // What the two chapters raised when they were named first: the chapter held for the operator, and each "Verse 1 and 2".
    .filter((d) => !d.chapterOpening && d.ref !== '2 Chronicles 25:1-2' && d.ref !== '2 Chronicles 29:1-2')
    .map((d) => ({ ref: d.ref, settled: d.settled }))

describe('a chapter of the book in hand named again with its verse', () => {
  it('takes the verse that opens the next paragraph, from the unsettled words', () => {
    const found = raisedAfterTheTwoChapters([
      [0, `${P1} ${P2} The Bible says in chapter 25.`, true],
      [1_000, `${P2} The Bible says in chapter 25. Verse one he said`]
    ])
    expect(found[found.length - 1]).toEqual({ ref: '2 Chronicles 25:1', settled: false })
  })

  it('takes it once settled, when the unsettled words never had it', () => {
    const found = raisedAfterTheTwoChapters([
      [0, `${P1} ${P2} The Bible says in chapter 25.`, true],
      [3_800, `${P2} The Bible says in chapter 25. Verse 1, he said, and Maziah was 25 years.`, true]
    ])
    expect(found.map((d) => d.ref)).toContain('2 Chronicles 25:1')
  })

  it('goes up from the unsettled words when said in one breath', () => {
    const found = raisedAfterTheTwoChapters([[0, `${P2} Light of the Lord. Let's not finish, just hold it. Chapter Twenty Nine Verse Two`]])
    expect(found).toEqual([{ ref: '2 Chronicles 29:2', settled: false }])
  })

  it('reads "the verse, two of twenty nine" as 29:2', () => {
    const found = raisedAfterTheTwoChapters([[0, `${P2} Just to see. you glorified. If you look at the verse, Two of twenty nine depart`]])
    expect(found).toEqual([{ ref: '2 Chronicles 29:2', settled: false }])
  })

  /*
   * On 8 Dec, in chapter 29, "But what happened in the second stage? Of verse
   * two twenty five" was 25:2: the settled words read "verse 2" in 29, and
   * 25:2 went up only from its reading, four seconds on, refused as a repeat.
   */
  const S = 'It is possible to do what is right in the sight of the Lord. But what happened in the second stage?'
  const in29 = `${P2} Let us go to chapter 29. Chapter 29, verse 2. Hezekiah did what was right in the sight.`

  it('reads "verse two twenty five" as 25:2, its chapter after it, from the unsettled words', () => {
    const found = raisedAfterTheTwoChapters([
      [0, in29, true],
      [10_000, S, true],
      [10_600, `${S} Of verse two`],
      [11_200, `${S} Of verse two twenty five`],
      [12_040, `${S} age of verse 2 25`, true],
      [14_300, `${S} age of verse 2 25 He said, but not with a perfect heart.`, true]
    ])
    expect(found).toEqual([
      { ref: '2 Chronicles 29:2', settled: true },
      { ref: '2 Chronicles 25:2', settled: false }
    ])
  })

  it('reads it so in the settled words too', () => {
    const found = raisedAfterTheTwoChapters([
      [0, in29, true],
      [10_000, `${S} age of verse 2 25 He said, but not with a perfect heart.`, true]
    ])
    expect(found.map((d) => d.ref)).toEqual(['2 Chronicles 29:2', '2 Chronicles 25:2'])
  })

  it('keeps the walk on in the chapter when the second number is no chapter named lately', () => {
    const found = raisedAfterTheTwoChapters([
      [0, in29, true],
      [10_000, `${S} And in verse 3 30 we see`, true]
    ])
    expect(found.map((d) => d.ref)).toEqual(['2 Chronicles 29:2', '2 Chronicles 29:3'])
  })

  it('keeps the walk on when the second number is the next verse, a chapter named lately or not', () => {
    const found = raisedAfterTheTwoChapters([
      [0, in29, true],
      [10_000, `${S} And in verse 24, 25 we see`, true]
    ])
    expect(found.map((d) => d.ref)).toEqual(['2 Chronicles 29:2', '2 Chronicles 29:24'])
  })

  it('waits for a round tens at the end of the unsettled words, which may grow', () => {
    // Chapter 20 named too, so "verse two twenty" could be 20:2 until "five" comes.
    const in20 = `${P2} And Second Chronicles 20, verse 15. The battle is not yours.`
    const found = raisedAfterTheTwoChapters([
      [0, in20, true],
      [5_000, `${in20} Let us go to chapter 29. Chapter 29, verse 2. Hezekiah did what was right in the sight.`, true],
      [10_000, S, true],
      [10_600, `${S} Of verse two twenty`],
      [11_200, `${S} Of verse two twenty five`]
    ])
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual([
      '2 Chronicles 20:15',
      '2 Chronicles 29:2',
      '2 Chronicles 25:2 (unsettled)'
    ])
  })

  it('is nothing for a chapter of the book not named lately', () => {
    const found = raisedAfterTheTwoChapters([
      [0, `${P1} ${P2} The Bible says in chapter 30.`, true],
      [1_000, `${P2} The Bible says in chapter 30. Verse one he said`]
    ])
    expect(found.map((d) => d.ref)).not.toContain('2 Chronicles 30:1')
  })

  it('is not the book in hand after another book is named, by a name that is an everyday word too', () => {
    // 8 Dec: 2 Timothy 1:7 read two minutes before, and then Acts 1:8 given ("Act of the apostle").
    const S = 'God has given you power. The Spirit of power. How do I know? Act of the apostle.'
    const found = detectionsOf(
      lines([
        [0, "How do I know? Second Timothy In chapter 1, verse 7, it's It said we are not given the spirit of fear.", true],
        [134_000, S, true],
        [134_600, `${S} Chapter`],
        [135_100, `${S} Chapter one verse eight`],
        [136_800, `${S} Apostles chapter 1, verse 8. He said,`, true]
      ])
    )
    expect(found.map((d) => d.ref)).toEqual(['2 Timothy 1:7', 'Acts 1:8'])
  })

  /*
   * 21 Jun (verse audit, 8 Dec night): "I'll read verse 22 of that same chapter
   * 28", six minutes after Genesis 28 was named, was held as a quotation.
   */
  it('reads "verse 22 of that same chapter 28" in the book in hand', () => {
    const found = detectionsOf(
      lines([
        [0, 'Genesis chapter 28 verse 20. And Jacob vowed a vow, saying, If God will be with me', true],
        [300_000, "In the mighty name of Jesus, we are praying. I'll read verse 22 of that same chapter 28. It says, and this stone which I have set as a pillar shall be God's house", true]
      ])
    )
    expect(found.map((d) => d.ref)).toContain('Genesis 28:22')
  })
})
