/**
 * A verse or a chapter given as an ordinal: "the tenth verse", "the
 * twenty-fifth chapter".
 *
 * Off the verse audit of 8 Dec 2026: nine readings over three services were
 * named this way and none went up as named. Only the digit form "10th verse"
 * was read, and only straight after the chapter, so "Psalm 51 the 10th verse"
 * (the "the" between them), "Isaiah chapter sixty, the third verse" (the word)
 * and "from verse one to the tenth verse" were each held as the top of the
 * chapter. A hymn's "first verse" and "the second chapter of my life" are not
 * a reference, and still are not.
 */
import { describe, expect, it } from 'vitest'
import { lines, raised } from './detector-harness'

describe('an ordinal verse', () => {
  it('reads "Psalm 51 the 10th verse"', () => {
    expect(
      raised(lines([[0, 'like the psalmist did like david cried out in psalm 51 the 10th verse he said create in me oh lord a clean heart', true]]))
    ).toEqual(['Psalms 51:10'])
  })

  it('reads "Psalm fifty one, the tenth verse" from the unsettled words', () => {
    expect(
      raised(lines([[0, 'The Psalmist did like David cried out in Psalm fifty one, the tenth verse he said create in me, O Lord, a clean heart']]))
    ).toEqual(['Psalms 51:10'])
  })

  it('reads "Isaiah chapter sixty, the third verse"', () => {
    expect(raised(lines([[0, 'In that Isaiah chapter sixty, the third verse the Bible says']]))).toEqual(['Isaiah 60:3'])
  })

  it('reads "Jeremiah chapter 17, the 10th verse"', () => {
    expect(
      raised(lines([[0, 'Jeremiah chapter 17, the 10th verse, the Bible says, I, the Lord, I do what? I search the heart of many.', true]]))
    ).toEqual(['Jeremiah 17:10'])
  })

  it('reads "1 Corinthians chapter 3 in the 13th verse"', () => {
    expect(raised(lines([[0, 'Because the Bible makes it clear to us in 1 Corinthians chapter 3 in the 13th verse. That the work of every man', true]]))).toEqual([
      '1 Corinthians 3:13'
    ])
  })

  it('reads "from verse one to the tenth verse" as a range', () => {
    expect(
      raised(
        lines([[0, 'Cain and Abel. In the book of Genesis in chapter 4, you can take time to read from verse 1 to the 10th verse. It was right that they both brought a sacrifice', true]])
      )
    ).toEqual(['Genesis 4:1-10'])
  })

  it('finishes a chapter with "The second verse." said after it', () => {
    const found = raised(
      lines([
        [0, 'If you turn with me, your Bible to the book of 2 Chronicles chapter 25.', true],
        [1_500, 'If you turn with me, your Bible to the book of 2 Chronicles chapter 25. The second verse.', true]
      ])
    )
    expect(found).toEqual(['2 Chronicles 25:2'])
  })

  it('reads "the twenty-third and the twenty-fourth" after the chapter', () => {
    const found = raised(
      lines([
        [0, 'And in truth, the book of John chapter 4', true],
        [2_000, 'And in truth, the book of John chapter 4 The twenty-third and the twenty-fourth word. God.', true]
      ])
    )
    expect(found).toEqual(['John 4:23-24'])
  })

  /*
   * 5 Jul (verse audit, 8 Dec night): "verse" left unsaid after an ordinal the
   * sentence stops at. "2 Chronicles chapter 7, the 14th." and "James chapter
   * four, the sixth to seven." never went up; "Proverbs chapter 3, the fifth."
   * put Proverbs 6:6 up.
   */
  it('reads "chapter 7, the 14th." and "chapter four, the sixth to seven."', () => {
    expect(raised(lines([[0, 'second 2 Chronicles chapter 7, the 14th. Fourteenth bars. He said, if my people', true]]))).toEqual(['2 Chronicles 7:14'])
    expect(raised(lines([[0, 'James chapter four, the sixth to seven. It says, submit thy, therefore, submit thyself to God.', true]]))).toEqual(['James 4:6-7'])
    const proverbs = raised(
      lines([[0, 'Faith in God. The book of Proverbs chapter 3, the fifth. sixth, and sixth verse, Proverbs chapter three: said, Trust in the Lord with all your heart', true]])
    )
    expect(proverbs).toContain('Proverbs 3:5')
    expect(proverbs).not.toContain('Proverbs 6:6')
  })
})

describe('an ordinal chapter', () => {
  it('reads "Second Chronicles. The twenty-fifth chapter" and its verses', () => {
    const found = raised(
      lines([
        [0, "Let's open our Bibles to Second Chronicles.", true],
        [4_000, "Let's open our Bibles to Second Chronicles. The twenty-fifth chapter", true],
        [10_000, "Let's open our Bibles to Second Chronicles. The twenty-fifth chapter Second Chronicles the 25th chapter.", true],
        [16_000, "Let's open our Bibles to Second Chronicles. The twenty-fifth chapter Second Chronicles the 25th chapter. Verse 1 and 2.", true]
      ])
    )
    expect(found).toContain('2 Chronicles 25:1-2')
    expect(found.filter((r) => !r.endsWith('(opening)'))).toEqual(['2 Chronicles 25:1-2'])
  })
})

describe('an ordinal that is not a reference', () => {
  it('leaves a hymn’s "first verse" alone after a reading', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('John chapter 3 verse 16 for God so loved the world that he gave his only begotten Son.')
      wait(30_000)
      d.onFinalLine('Let us all stand and sing the first verse again.')
      wait(10_000)
      d.onFinalLine('And the second verse, everybody.')
    })
    expect(found).toEqual(['John 3:16'])
  })

  it('leaves "the second chapter of my life" alone', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Romans chapter 8 verse 28 says all things work together for good.')
      wait(30_000)
      d.onFinalLine('When I moved to this city, that was the second chapter of my life.')
    })
    expect(found).toEqual(['Romans 8:28'])
  })

  it('leaves "the first time" after a chapter alone', () => {
    expect(raised(lines([[0, 'every single prayer Jeremiah 33 first time he called unto me', true]]))).not.toContain('Jeremiah 33:1')
  })

  it('leaves "chapter 1, the third day" alone', () => {
    expect(raised(lines([[0, 'In Genesis chapter 1, the third day God made the dry land appear.', true]]))).toEqual(['Genesis 1:1 (opening)'])
  })
})
