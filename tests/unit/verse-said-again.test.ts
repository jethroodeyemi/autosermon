/**
 * A reference the settled words name again, after other verses went up, may
 * go up again.
 *
 * On 19 Jul (verse audit, 9 Dec) the texts were listed, "1 Corinthians 3:11,
 * Psalm 11:3, Matthew 7:24 to 27", and then read one by one under their names.
 * The unsettled words had nothing new for the second naming of the first (it
 * was ten seconds after the first), and Auto live refused the settled one as
 * a repeat while Matthew 7 stood on the screens. The settled words' own
 * naming is marked (Detection.saidNow), as the unsettled words' always is.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines } from './detector-harness'
import { autoLiveIsNew } from '../../src/renderer/src/store'

const LIST = 'Our texts this morning: 1 Corinthians 3:11, Psalm 11:3, Matthew 7:24 to 27.'

describe('a reference named again in the settled words', () => {
  it('is marked as said now', () => {
    const found = detectionsOf(lines([[0, LIST, true], [17_000, `${LIST} So 1 Corinthians 3:11 says, For other foundation can no man lay than that is laid.`, true]]))
    const again = found.filter((d) => d.ref === '1 Corinthians 3:11')
    expect(again.length).toBe(2)
    expect(again[1]?.saidNow).toBe(true)
  })

  it('is not marked when the settled words only settle the unsettled words, or the window is read again', () => {
    const found = detectionsOf(
      lines([
        [0, 'Turn with me to John chapter three verse sixteen'],
        [2_000, 'Turn with me to John chapter 3 verse 16. For God so loved the world', true],
        [20_000, 'Turn with me to John chapter 3 verse 16. For God so loved the world that he gave his only begotten son', true]
      ])
    )
    expect(found.filter((d) => d.saidNow)).toEqual([])
  })

  it('goes up again over the verse put up since, as one the unsettled words name does', () => {
    const decided = new Map<string, number>()
    expect(autoLiveIsNew('1 Corinthians 3:11', 0, decided)).toBe(true)
    expect(autoLiveIsNew('Matthew 7:24-27', 10_000, decided)).toBe(true)
    expect(autoLiveIsNew('1 Corinthians 3:11', 17_000, decided)).toBe(false)
    expect(autoLiveIsNew('1 Corinthians 3:11', 17_000, decided, true)).toBe(true)
  })
})
