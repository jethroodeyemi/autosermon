/**
 * "2 Kings chapter 6 from verse, let's take it from 15 to 18": the word
 * "verse" said without its number, and the range a few words on.
 *
 * On 28 Jun (verse audit, 8 Dec night) the chapter was held for the operator
 * as its opening, and none of the four verses read went up.
 */
import { describe, expect, it } from 'vitest'
import { paragraphs, raised } from './detector-harness'

describe('a range given a few words after "verse"', () => {
  it('is the range of the chapter named before it', () => {
    expect(
      raised(
        paragraphs([
          [0, 'When you can see from your heart, you have created, nobody doubts what it is. 2 Kings chapter 6.'],
          [11_700, "2 Kings chapter 6 from verse, let's take it from 15 to 18."],
          [17_300, 'Second Kings'],
          [20_000, 'And when the servant of the man of God arose early and went out, there was an army.']
        ])
      )
    ).toEqual(['2 Kings 6:1 (opening)', '2 Kings 6:15-18'])
  })

  it('needs the word "verse" before it, and a range that counts nothing', () => {
    expect(raised(paragraphs([[0, 'Turn with me to Genesis chapter 6. From 15 to 18 of them came.']]))).toEqual(['Genesis 6:1 (opening)'])
    expect(raised(paragraphs([[0, 'Turn with me to Genesis chapter 6. The verse says from 15 to 18 people were there.']]))).toEqual([
      'Genesis 6:1 (opening)'
    ])
  })
})
