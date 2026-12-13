/**
 * A verse cited past the end of its chapter goes up as the verse being read,
 * when exactly one verse a digit away — or with the two numbers the other way
 * round — is what the words after it read.
 *
 * On 8 Dec 2026 (verse audit) a preacher said "the book of Jeremiah chapter 11
 * and verse 29" and read "I know the thoughts I have for you … thoughts of good
 * and not of evil to give you an expected end": Jeremiah 29:11, the numbers
 * swapped, and Jeremiah 11 has 23 verses. Another said "Psalm 61, verse 11 and
 * 12" and read "give us help from trouble": Psalm 60:11, and Psalm 61 has 8.
 * A verse the chapter does not have is dropped as misheard (VerseRef.pastTheEnd),
 * so nothing went up for either, while the church read them.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, paragraphs } from './detector-harness'

const versesUp = (steps: Array<[number, string]>): string[] =>
  detectionsOf(paragraphs(steps))
    .filter((d) => !d.chapterOpening)
    .map((d) => d.ref)

describe('a verse cited past the end of its chapter', () => {
  it('is the verse with its numbers the other way round, once that is read', () => {
    expect(
      versesUp([
        [0, "But what I'm living with you today is what he said in the book of Jeremiah chapter 11 and verse 29. He says,"],
        [2_800, 'He says, I know the thoughts I have for you.'],
        [9_000, 'They thoughts of good and not of evil to give you an expected end. Whatever the mountain is.']
      ])
    ).toEqual(['Jeremiah 29:11'])
  })

  it('is the verse a digit away, once that is read', () => {
    expect(
      versesUp([
        [0, "When all of man's wisdom, knowledge, and experience has failed. The Psalm Psalm sixty one verse 11"],
        [5_400, 'Psalm 61, verse 11 and 12. Thank you, technical.'],
        [9_700, 'He said, give us help from trouble.']
      ])
    ).toEqual(['Psalms 60:11'])
  })

  it('is nothing while the words read none of them', () => {
    expect(
      versesUp([
        [0, "When all of man's wisdom, knowledge, and experience has failed. The Psalm Psalm sixty one verse 11"],
        [5_400, 'Psalm 61, verse 11 and 12. Thank you, technical.'],
        [9_700, 'We thank God for this morning, and for everyone who came out to worship with us.']
      ])
    ).toEqual([])
  })
})
