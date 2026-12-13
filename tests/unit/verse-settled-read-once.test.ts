/**
 * The unsettled words go on from settled ones, and the references the settled
 * words read are theirs to decide.
 *
 * 12 Apr (verse audit, 8 Dec night): the unsettled words had "Philippians
 * chapter two verse five says" and Philippians 2:5 went up. The paragraph
 * settled as "Philippians chapter 2, verse 3:5 says, Philippians 2:5 says,
 * Jesus humbled himself in obedience."; the settled path passed over the 2:3
 * in it, said before the verse already up, and the next unsettled words, "And
 * it was", read the paragraph again and put Philippians 2:3 up over 2:5.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines } from './detector-harness'

const BEFORE = "Be taking the position of prominence that today his name, the devil cannot, you don't even need him, only his name."
const SETTLED = 'Philippians chapter 2, verse 3:5 says, Philippians 2:5 says, Jesus humbled himself in obedience.'

describe('a reference the settled words read', () => {
  it('is not raised by the unsettled words that go on from them', () => {
    const found = detectionsOf(
      lines([
        [0, `${BEFORE} Philippians chapter two verse five says`],
        [600, `${BEFORE} Philippians chapter two verse five says Philippians two five says Jesus humbled himself`],
        [1_800, `${BEFORE} ${SETTLED}`, true],
        [3_400, `${SETTLED} And it was`],
        [4_000, `${SETTLED} And it was highly exalted`]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toEqual(['Philippians 2:5 (unsettled)'])
  })

  it('still goes up when the words that go on from them name it', () => {
    const found = detectionsOf(
      lines([
        [0, `${BEFORE} Philippians chapter two verse five says`],
        [1_800, `${BEFORE} ${SETTLED}`, true],
        [3_400, `${SETTLED} And now look at Philippians 2 verse 3`]
      ])
    )
    expect(found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)).toContain('Philippians 2:3 (unsettled)')
  })
})
