/**
 * References given in the shapes the parser misread, off the verse audit of
 * 8 Dec 2026 (14 recorded services). Each is the words as the recogniser
 * wrote them; the negative cases are the readings each rule must not change.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines, paragraphs, raised } from './detector-harness'

describe('a chapter said twice in front of its verse', () => {
  it('reads "Philippians 4:4:13" as 4:13', () => {
    expect(
      raised(lines([[0, 'God can do all things. Philippians 4:4:13 says, I can do all things through Christ who strengthens.', true]]))
    ).toEqual(['Philippians 4:13'])
  })

  it('reads "Matthew 40 | Fourteen verse thirty" as Matthew 14:30', () => {
    const found = raised(
      paragraphs([
        [0, 'one of the texts in Matthew 40'],
        [3_000, 'Fourteen verse thirty says that, and before that, it said that Jesus called.']
      ])
    )
    expect(found).toEqual(['Matthew 14:30'])
  })

  it('leaves a chapter and verse with a number after them', () => {
    expect(raised(lines([[0, 'John 3:16:17 for God so loved the world', true]]))).toEqual(['John 3:16'])
  })
})

describe('a range past the last chapter of the book', () => {
  it('reads "Matthew 14 to 30" as Matthew 14:30', () => {
    expect(raised(lines([[0, 'The first one is in Matthew 14 to 30. God intervenes when you are sinking.', true]]))).toEqual(['Matthew 14:30'])
  })

  it('still reads a range of chapters the book has as chapters', () => {
    expect(raised(lines([[0, 'Read Genesis 1 to 3 this week at home, all of it.', true]]))).toEqual(['Genesis 1:1 (opening)'])
  })
})

describe('whole chapters', () => {
  it('holds "Numbers | Thirteen to fourteen" as an opening, not two chapters on the screens', () => {
    const found = raised(
      paragraphs([
        [0, 'The book of Numbers'],
        [3_000, 'Thirteen to fourteen of his liberal.'],
        [5_000, 'Obviously, for time, we will not go through it, right? This is basically about the Israelites and the promised land.']
      ])
    )
    expect(found).toEqual(['Numbers 13:1 (opening)'])
  })
})

describe('a full stop before a numbered book', () => {
  it('does not take the number of "2 Kings" as the verse of the chapter before it', () => {
    const found = raised(
      paragraphs([
        [0, '2 Kings chapter 7.'],
        [2_000, '2 Kings chapter 7 is a situation where there was a'],
        [8_000, 'great mountain before the people'],
        [10_000, 'The people of the Lord. 2 Kings.'],
        [12_000, "chapter 7, I'll read from verses 1 to 6 and I'll read verse 18. He says,"]
      ])
    )
    expect(found).not.toContain('2 Kings 7:2')
    expect(found).toContain('2 Kings 7:1-6')
  })

  it('still reads "John 3. 16" as John 3:16', () => {
    expect(raised(lines([[0, 'John 3. 16 For God so loved the world', true]]))).toEqual(['John 3:16'])
  })
})

describe('a verse said before its book and chapter', () => {
  it('reads "from verse 20 of that same Daniel 6"', () => {
    expect(raised(lines([[0, "If you look at, I think it's from verse 20 of that same Daniel 6.", true]]))).toEqual(['Daniel 6:20'])
  })

  it('reads it from the unsettled words too', () => {
    expect(raised(lines([[0, 'Look at I think it is from verse twenty of that same Daniel six did you see']]))).toEqual(['Daniel 6:20'])
  })
})

describe('a verse named later in a line with another reference in it', () => {
  it('reads "Matthew 27, and I think verse 43" beside Daniel 3:15', () => {
    const found = raised(
      paragraphs([
        [0, 'In Daniel 3:15, Nebuchadnezzar asked and said, Who is that God?'],
        [6_000, 'That shall deliver you out. of my hands. chief priest also mocked him with the same question.'],
        [20_000, 'In Matthew 27, and I think verse 43, it says, He trusted in God.']
      ])
    )
    expect(found).toEqual(['Daniel 3:15', 'Matthew 27:43'])
  })

  it('reads the verse after a book put right: "Matthew chapter 18 … sorry Luke chapter 18 … from verse 11"', () => {
    const found = raised(
      lines([
        [
          0,
          'Matthew chapter 18 in Matthew chapter 18 sorry Luke chapter 18 the Bible is speaking from verse 11 that two people who went to the temple to pray',
          true
        ]
      ])
    )
    expect(found).toContain('Luke 18:11')
    expect(found).not.toContain('Matthew 18:11')
  })

  it('does not give a verse to the chapter before another book', () => {
    const found = raised(lines([[0, 'Read Romans 8 tonight, and then John 3 verse 16 tomorrow.', true]]))
    expect(found).not.toContain('Romans 8:16')
    expect(found).toContain('John 3:16')
  })
})

describe('"verse A, B" where A is a chapter', () => {
  it('reads "in verse 17, 28" after 1 Samuel 16 as 1 Samuel 17:28', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('1 Samuel chapter 16 and verse 7. God speaking to Samuel.')
      wait(55_000)
      d.onFinalLine('And in verse 17, 28, we see the reason why God rejected him.')
    })
    expect(found).toEqual(['1 Samuel 16:7', '1 Samuel 17:28'])
  })

  it('still reads "verse 17, 18" in a chapter that has both as the walk on', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('1 Samuel chapter 16 and verse 7. God speaking to Samuel.')
      wait(30_000)
      d.onFinalLine('And in verse 17, 18, Saul said provide me now a man.')
    })
    expect(found).toEqual(['1 Samuel 16:7', '1 Samuel 16:17'])
  })

  // On 8 Dec the unsettled words had "Verse seventeen twenty eight we see" 2.7 s before they settled.
  it('reads it from the unsettled words, once a word has come after the second number', () => {
    const P = 'But the Lord looks at the had a heart and in'
    const found = detectionsOf(
      lines([
        [0, '1 Samuel chapter 16 and verse 7. God speaking to Samuel.', true],
        [53_000, P, true],
        [53_500, `${P} Verse seventeen`],
        [54_600, `${P} Verse seventeen twenty`],
        [55_200, `${P} Verse seventeen twenty eight we see`],
        [57_860, `${P} And in verse 17, 28, we see the reason why God rejected him.`, true]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual(['1 Samuel 16:7', '1 Samuel 17:28 (unsettled)'])
  })

  it('leaves the unsettled words a walk on in the chapter, and a number that counts something', () => {
    const P = 'But the Lord looks at the heart and in'
    const found = raised(
      lines([
        [0, '1 Samuel chapter 16 and verse 7. God speaking to Samuel.', true],
        [30_000, `${P} verse seventeen eighteen Saul said`],
        [31_000, `${P} verse seventeen eighteen Saul said provide me. And in verse seventeen twenty eight`],
        [31_600, `${P} verse seventeen eighteen Saul said provide me. And in verse seventeen twenty eight people`]
      ])
    )
    expect(found).toEqual(['1 Samuel 16:7'])
  })

  it('is not read in the settled chapter while the unsettled words have moved to another book', () => {
    const P = 'Turn with me to Mark chapter four verse three. A sower went out to sow. And in verse seventeen twenty eight we see'
    const found = detectionsOf(
      lines([
        [0, '1 Samuel chapter 16 and verse 7. God speaking to Samuel.', true],
        [30_000, 'Turn with me to Mark chapter four verse three. A sower'],
        [31_000, P]
      ])
    )
    expect(found.map((d) => d.ref)).toEqual(['1 Samuel 16:7', 'Mark 4:3'])
  })
})

describe('a chapter of the book in hand named again with its verse', () => {
  const opening = (d: Parameters<Parameters<typeof raised>[0]>[0], wait: (ms: number) => void): void => {
    d.onFinalLine("Let's open our Bibles to Second Chronicles. The twenty-fifth chapter Second Chronicles the 25th chapter.")
    wait(11_000)
    d.onFinalLine('Verse 1 and 2. And we will do a comparison of these with Second Chronicles 29. Verse 1 and 2, to look at the lives of two kings.')
    wait(11_000)
  }

  it('reads "in chapter 25. Verse 1" in 2 Chronicles beside chapter 29', () => {
    const found = raised((d, wait) => {
      opening(d, wait)
      d.onFinalLine('The Bible says in chapter 25. Verse 1, he said, and Amaziah was 25 years.')
    })
    expect(found.at(-1)).toBe('2 Chronicles 25:1')
  })

  it('puts "verse 2" in chapter 25 when "In chapter 25" follows it', () => {
    const found = raised((d, wait) => {
      opening(d, wait)
      d.onFinalLine('Let us go to chapter 29. Hezekiah began to reign when he was twenty five years old.')
      wait(12_000)
      d.onFinalLine('Let us go to chapter 29. Hezekiah began to reign when he was twenty five years old. And if you go to verse 2')
      wait(4_000)
      d.onFinalLine('Let us go to chapter 29. Hezekiah began to reign when he was twenty five years old. And if you go to verse 2 In chapter 25, Amaziah did what was right in the sight of the Lord.')
    })
    expect(found.at(-1)).toBe('2 Chronicles 25:2')
  })

  it('not a chapter of another book, or one not named with this book', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('Turn with me to Mark chapter 9 verse 23. All things are possible to him that believeth.')
      wait(20_000)
      d.onFinalLine('In chapter 3, verse 19 of my own story, I found the Lord.')
    })
    expect(found).toEqual(['Mark 9:23'])
  })
})
