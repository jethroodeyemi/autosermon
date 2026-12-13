/**
 * Words that show the chapter was misheard put nothing up from it.
 *
 * On 13 Sep (verse audit, 9 Dec) Isaiah 58:8-9 was up from the unsettled words
 * and the settled words wrote "Isaiah 8:58, 8 to 9": 8:58 is no verse, and the
 * "8 to 9" after it went up as Isaiah 8:8-9 for seven seconds. Minutes later
 * Isaiah 60 was mentioned in passing, 58:8-9 was read again, and its "glory
 * of the Lord" and "arise" confirmed Isaiah 60:1, held as the chapter's
 * opening, over it for a minute and three quarters.
 *
 * Until the chapter is named again: in another service "Isaiah chapter 26,
 * verse 23, Isaiah, Isaiah chapter 26 verse 3" put the misheard verse right.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines } from './detector-harness'

const refs = (found: ReturnType<typeof detectionsOf>): string[] => found.map((d) => `${d.ref}${d.chapterOpening ? ' (opening)' : ''}`)

describe('a chapter the words show misheard', () => {
  it('has no list read after a verse it lacks', () => {
    const found = refs(detectionsOf(lines([[0, 'Look at Isaiah 58, verse 8 to 9. Say, then your salvation will come. New Living Translation. Isaiah 8:58, 8 to 9.', true]])))
    expect(found).toContain('Isaiah 58:8-9')
    expect(found.filter((r) => r.startsWith('Isaiah 8:'))).toEqual([])
  })

  it('held as an opening, is not confirmed by a reading once another verse went up', () => {
    const found = refs(
      detectionsOf(
        lines([
          [0, 'Remember what Isaiah chapter 60 told us about the people.', true],
          [20_000, 'Remember what Isaiah chapter 60 told us about the people. Look at Isaiah 58, verse 8 to 9 in the New Living Translation.', true],
          [40_000, 'Arise, shine; for thy light is come, and the glory of the Lord is risen upon thee, he said, the glory of the Lord will protect you from behind.', true]
        ])
      )
    )
    expect(found).toContain('Isaiah 58:8-9')
    expect(found).not.toContain('Isaiah 60:1')
  })

  it('takes the chapter named again after the misheard verse', () => {
    const P = 'Our text this morning, Isaiah chapter 26, verse 23, Isaiah, Isaiah chapter twenty six verse three, Thou wilt keep him in perfect peace'
    expect(refs(detectionsOf(lines([[0, P]])))).toContain('Isaiah 26:3')
    expect(refs(detectionsOf(lines([[0, 'Our text this morning, Isaiah chapter 26, verse 23, Isaiah, Isaiah chapter 26, verse 3.', true]])))).toContain('Isaiah 26:3')
  })
})
