import { describe, expect, it } from 'vitest'
import { lines, paragraphs, raised } from './detector-harness'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'

/*
 * 11 Oct (verse audit, 8 Dec night): Ephesians 2:8 was read, and a minute and
 * a half later "In the book of Titus, chapter 2, Titus chapter 2, from verse.
 * From verse 11 to 12, the Bible says, For grace of God that bringeth
 * salvation". Titus 2:11 went up from the unsettled words; when the reading
 * settled, "verse 11 to 12" was carried onto Ephesians 2, the last chapter
 * placed, and Ephesians 2:11-12 went up over Titus.
 */
const EPHESIANS = 'In Ephesians chapter 2, verse 8, the Bible says, For by grace are ye saved through faith.'
const TITUS = 'To affection. In the book of Titus, chapter 2, Titus chapter 2, from verse.'

describe('a bare verse after a chapter held for it', () => {
  it('reads "from verse. From verse 11 to 12" as the verses of the chapter before it', () => {
    expect(normaliseForDetection('Titus chapter 2, from verse. From verse 11 to 12, the Bible says')).toContain('Titus 2:11-12')
  })

  it('is the held chapter’s verse, not the one placed before it', () => {
    const found = raised(
      lines([
        [0, EPHESIANS, true],
        [70_000, `${EPHESIANS} ${TITUS}`, true],
        [70_500, `${EPHESIANS} ${TITUS} Eleven to thirty`],
        [85_000, `${EPHESIANS} ${TITUS} From verse 11 to 12, the Bible says, For grace of God that bringeth salvation that appears to all men.`, true]
      ])
    )
    expect(found).toContain('Titus 2:11-12')
    expect(found.filter((ref) => ref.startsWith('Ephesians 2:1'))).toEqual([])
  })

  /*
   * 7 Jun (verse audit, 8 Dec night): Exodus 33:14-15 had been preached on,
   * and then "Galatians in chapter 12 in verse 1" (Revelation 12:11, the book
   * misheard), "verse 11.", "Revelation in chapter 12, in verse 11". The bare
   * "verse 11" went to Exodus 33 and Exodus 33:11 went up.
   */
  it('is not carried past another chapter named just before it, its book misheard', () => {
    const found = raised(
      paragraphs([
        [0, 'Exodus chapter thirty-three Verses fourteen and fifteen. When God promised means Israel'],
        [60_000, "We talk about the presence, we're talking about the intestine now, the blood, the fluid that flows through him,"],
        [62_000, 'Galatians in chapter 12 in verse 1'],
        [64_000, 'verse 11.'],
        [67_000, 'Revelation in chapter 12, in verse 11. The Bible says.']
      ])
    )
    expect(found).toEqual(['Exodus 33:14-15', 'Revelation 12:11'])
    // A walk through the chapter in hand still carries.
    expect(
      raised(
        paragraphs([
          [0, 'Turn with me to Romans chapter 8 verse 28. And we know that all things work together for good'],
          [20_000, 'Now look at what Romans chapter 8 says next.'],
          [25_000, 'verse 29 says, For whom he did foreknow']
        ])
      )
    ).toEqual(['Romans 8:28', 'Romans 8:29'])
  })

  it('takes a verse said on its own after it to that chapter', () => {
    const found = raised(
      lines([
        [0, EPHESIANS, true],
        [70_000, `${EPHESIANS} ${TITUS}`, true],
        [70_500, `${EPHESIANS} ${TITUS} Eleven to thirty`],
        [85_000, `${EPHESIANS} ${TITUS} And then verse 11 to 12, the Bible says, For grace of God that bringeth salvation that appears to all men.`, true]
      ])
    )
    expect(found).toContain('Titus 2:11-12')
    expect(found.filter((ref) => ref.startsWith('Ephesians 2:1'))).toEqual([])
  })

  /*
   * 2 Aug (verse audit, 8 Dec night): "Zachariah from chap chapter four from
   * the sixth verse" named Zechariah 4 in words the parser could not read, and
   * "Verse 7 says, Who art thou, O great mountain" was carried onto John 3,
   * preached on before: John 3:7 went up for two minutes.
   */
  it('is not carried past a chapter said with its book since, though the parser could not read it', () => {
    const found = raised(
      lines([
        [0, 'Turn with me to John chapter 3 verse 16. For God so loved the world.', true],
        [60_000, 'The book of Zachariah. Can we quickly read? Zachariah from chap chapter four from the sixth verse.', true],
        [75_000, 'In the name of Jesus. Verse 7 says, Who art thou, O great mountain.', true]
      ])
    )
    expect(found).not.toContain('John 3:7')
  })
})
