/**
 * A verse up, said again, and its book misheard by the unsettled words.
 *
 * s01 (13 Dec): "Song of Solomon chapter three verse one" was said again
 * seventeen seconds after it went up, the unsettled words heard "Psalms one
 * chapter three verse one", and Psalm 3:1 went up over it. The settled words
 * had the book right, but that was the verse raised moments before, so
 * nothing put it back, and Psalm 3:1 stood for two minutes.
 */
import { describe, expect, it } from 'vitest'
import { lines, raised } from './detector-harness'

describe('a verse said again under a misheard book', () => {
  it('does not put up the other book from the unsettled words', () => {
    const first = 'Let us read from the Song of Solomon, chapter 3, verse 1.'
    const found = raised(
      lines([
        [0, first, true],
        [17_000, `${first} Now look at it again. Psalms one chapter three verse one`],
        [18_500, `${first} Now look at it again. Song of Solomon chapter 3 verse 1.`, true]
      ])
    )
    expect(found).not.toContain('Psalms 3:1')
    expect(found).toContain('Song of Solomon 3:1')
  })

  it('still puts up another book with the same numbers once the words settle', () => {
    const first = 'The best known verse is John 3:16.'
    const found = raised(
      lines([
        [0, first, true],
        [10_000, `${first} And then there is 1 John 3:16`],
        [11_500, `${first} And then there is 1 John 3:16. Hereby perceive we the love of God.`, true]
      ])
    )
    expect(found).toEqual(['John 3:16', '1 John 3:16'])
  })

  it('puts it up from the unsettled words once a minute has gone', () => {
    const first = 'The best known verse is John 3:16.'
    const found = raised(
      lines([
        [0, first, true],
        [61_000, 'Turn with me to 1 John 3:16']
      ])
    )
    expect(found).toEqual(['John 3:16', '1 John 3:16'])
  })
})
