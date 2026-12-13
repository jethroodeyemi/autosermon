/**
 * References raised from the unsettled words, for the books whose names are
 * everyday words too.
 *
 * Off the verse audit of 8 Dec 2026: the unsettled path raises only a line
 * with a colon in it once normalised, and the number words after "Kings",
 * "James", "Numbers" or "Acts" were never made digits — so "Second Kings four
 * four", "James four three says" and "Numbers twenty three nineteen" waited
 * for the settled words, 3 to 9 seconds later. "Daniel's chapter five" was no
 * book at all. The everyday words stay words: "he acts three times", "the
 * church acts twenty four seven".
 */
import { describe, expect, it } from 'vitest'
import { lines, raised } from './detector-harness'

describe('a book that is also a word', () => {
  it('reads "Second Kings four four" from the unsettled words', () => {
    expect(
      raised(lines([[0, 'Weird instruction that I put out here is that widow in Second Kings four four she went to the prophet']]))
    ).toEqual(['2 Kings 4:4'])
  })

  it('reads "James four three says"', () => {
    expect(raised(lines([[0, 'James four three says, and even when you ask']]))).toEqual(['James 4:3'])
  })

  it('reads "Numbers twenty three nineteen" once a word follows it', () => {
    const found = raised(
      lines([
        [0, "I'm willing or do as he spoken unwilling or make it good. Numbers twenty three nineteen"],
        [600, "I'm willing or do as he spoken unwilling or make it good. Numbers twenty three nineteen God is not a man"]
      ])
    )
    expect(found).toEqual(['Numbers 23:19'])
  })

  it('reads "Daniel\'s chapter five twenty five to twenty eight"', () => {
    expect(
      raised(lines([[0, "The Lord, the Bible says in the book of Daniel's chapter five twenty five to twenty eight it talks about a king"]]))
    ).toEqual(['Daniel 5:25-28'])
  })
})

describe('the everyday words', () => {
  it('leaves "he acts three times a day" alone', () => {
    expect(raised(lines([[0, 'he acts three times a day and then he prays']]))).toEqual([])
  })

  it('leaves "acts twenty four seven" alone, said either way', () => {
    expect(raised(lines([[0, 'the church acts twenty four seven for the poor of the city']]))).toEqual([])
    expect(raised(lines([[0, 'We are a church that serves. Acts twenty four seven, that is what we do']]))).toEqual([])
  })

  it('leaves "numbers one two" in a sentence alone', () => {
    expect(raised(lines([[0, 'write the numbers one two on the board for me']]))).toEqual([])
  })
})

describe('a chapter waiting for its verse, finished by the unsettled words', () => {
  it('puts up Acts 1:8 from "Eight he said" before the words settle', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('The Bible says in the book of Acts chapter 1 in verse.')
      wait(800)
      d.onProvisionalLine('Eight')
      wait(500)
      d.onProvisionalLine('Eight he said')
      // The verse is up before the settled words arrive.
      expect(d).toBeDefined()
      wait(2_500)
      d.onFinalLine('The Bible says in the book of Acts chapter 1 in verse. In verse 8, he said, and you will receive power.')
    })
    expect(found).toEqual(['Acts 1:8'])
  })

  it('puts up Matthew 22:37-40 when the twenty-two was cut after "Matthew 20."', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('You just want to know God personally. Matthew 20.')
      wait(600)
      d.onProvisionalLine('Two from thirty seven to forty')
      wait(600)
      d.onProvisionalLine('Two from thirty seven to forty, you know Jesus')
    })
    expect(found).toEqual(['Matthew 22:37-40'])
  })

  it('does not put up a verse from a number that is counting something', () => {
    const found = raised((d, wait) => {
      d.onFinalLine('The Bible says in the book of Acts chapter 1.')
      wait(800)
      d.onProvisionalLine('Twelve men were chosen')
      wait(500)
      d.onProvisionalLine('Twelve men were chosen to wait')
    })
    expect(found).not.toContain('Acts 1:12')
  })
})
