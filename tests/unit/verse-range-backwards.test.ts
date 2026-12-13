/**
 * A range that ends before it begins: one of its numbers was misheard.
 *
 * On 28 Jun (verse audit, 8 Dec night) the woman with the issue of blood,
 * Matthew 9:20-21, reached the unsettled words as "verse twenty twenty two
 * twenty one" and went up as 9:20; the settled words had "verse 23 to 21",
 * and 9:23 went up over it. Over the settled words of 30 services it was the
 * only verse range that ran backwards.
 */
import { describe, expect, it } from 'vitest'
import { parseReferences } from '../../src/main/services/bible/parser'
import { detectionsOf, lines } from './detector-harness'

describe('a range that runs backwards', () => {
  it('is marked by the parser, its first number kept', () => {
    const [ref] = parseReferences('Matthew chapter 9, verse 23 to 21. She said')
    expect(ref).toMatchObject({ book: 'Matthew', chapter: 9, verse: 23, backwards: true })
    expect(ref?.endVerse).toBeUndefined()
    expect(parseReferences('Matthew 9:20 to 21')[0]?.backwards).toBeUndefined()
  })

  it('puts nothing up over the verse the unsettled words had', () => {
    const P = 'And then they became the crystallization of that possibility.'
    const found = detectionsOf(
      lines([
        [0, P, true],
        [5_000, `${P} Um existed the woman of the issue of Lord said in her heart Matthew chapter nine verse twenty`],
        [5_600, `${P} Um existed the woman of the issue of Lord said in her heart Matthew chapter nine verse twenty twenty two twent`],
        [6_200, `${P} Um existed the woman of the issue of Lord said in her heart Matthew chapter nine verse twenty twenty two twenty one she`],
        [10_700, `${P} Existed. The woman of the issue of blood said in her heart, Matthew chapter 9, verse 23 to 21. She said, If I can, you see, she saw something.`, true]
      ])
    )
    expect(found.map((d) => d.ref)).toEqual(['Matthew 9:20'])
  })
})
