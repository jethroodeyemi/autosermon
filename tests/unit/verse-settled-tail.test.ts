/**
 * A verse the settled words end on, held for the words after it.
 *
 * The settled words cut a number at a full stop, and the rest of it opens the
 * next paragraph: on 19 Jul "verse 8." was the front of eighteen, on 28 Jun
 * "verse 20." of twenty-four, on 27 Sep "verse 2." of twelve, and each verse
 * went up for half a second to a second and a half before the right one
 * (verse audit, 9 Dec). A units or a round tens the words stop on waits until
 * the words after it open with anything but a number, or settle.
 */
import { describe, expect, it } from 'vitest'
import { detectionsOf, lines, raisedAt } from './detector-harness'

const show = (found: ReturnType<typeof detectionsOf>): string[] => found.map((d) => `${d.ref}${d.settled === false ? ' (unsettled)' : ''}`)

describe('a verse the settled words end on', () => {
  it('is not put up when the words after it make it another', () => {
    const P = 'and our text is taken from Hebrews chapter 4 verse 16. and 1st Corinthians chapter 9 verse 20.'
    expect(
      show(detectionsOf(lines([[0, P, true], [700, `${P} Twenty`], [1_300, `${P} Twenty four`], [6_900, `${P} 24 to 27. And we will read it together.`, true]])))
    ).toEqual(['Hebrews 4:16', '1 Corinthians 9:24 (unsettled)', '1 Corinthians 9:24-27'])
    const T = 'turn with me to 1 Thessalonians chapter 5 verse 8.'
    expect(show(detectionsOf(lines([[0, T, true], [600, `${T} Eighteen`], [1_400, `${T} Verse 18`, true]]))).filter((r) => r.startsWith('1 Thessalonians 5:8'))).toEqual([])
    const L = 'Leviticus chapter 6, verse 2.'
    const lev = show(detectionsOf(lines([[0, L, true], [700, `${L} Twelve and thirteen`], [3_000, `${L} Twelve and Thirteen, the fire shall ever be burning upon the altar`, true]])))
    expect(lev.filter((r) => r.startsWith('Leviticus 6:2'))).toEqual([])
    expect(lev.some((r) => r.startsWith('Leviticus 6:12'))).toBe(true)
  })

  it('is found in words that repeat only the paragraph it ended', () => {
    // The settled line is the window of paragraphs; the unsettled one after it can hold only the last of them.
    const W = 'We have been talking about the fire. It came down from heaven. Leviticus chapter 6, verse 2.'
    const L = 'Leviticus chapter 6, verse 2.'
    const found = show(
      detectionsOf(lines([[0, W, true], [500, `${L} Twelve`], [1_100, `${L} Twelve and thirteen`], [3_000, `${L} Twelve and Thirteen, the fire shall ever be burning upon the altar`, true]]))
    )
    expect(found.filter((r) => r.startsWith('Leviticus 6:2'))).toEqual([])
    expect(found.some((r) => r.startsWith('Leviticus 6:12'))).toBe(true)
  })

  it('is not held when the unsettled words already stopped on it', () => {
    const found = detectionsOf(
      lines([
        [0, 'Turn with me to the prophet, 41 verse seven'],
        [1_200, 'Turn with me to the prophet Isaiah 41, verse 7.', true],
        [2_800, 'Turn with me to the prophet Isaiah 41, verse 7. So the carpenter encouraged the goldsmith']
      ])
    )
    expect(show(found)).toEqual(['Isaiah 41:7'])
    expect(raisedAt.get(found[0]!)).toBe(1_200)
  })

  it('is not held when the unsettled words already stopped on it, spelled out', () => {
    // Bare number words stay words until "verse" is next to them, so the range's end is read from the last words.
    const found = detectionsOf(
      lines([
        [0, 'Turn with me to the prophet, 41 verse one to two'],
        [1_200, 'Turn with me to the prophet Isaiah 41, verse 1 to 2.', true],
        [2_800, 'Turn with me to the prophet Isaiah 41, verse 1 to 2. Keep silence before me, O islands']
      ])
    )
    expect(show(found)).toEqual(['Isaiah 41:1-2'])
    expect(raisedAt.get(found[0]!)).toBe(1_200)
  })

  it('is held when the number is new in the settled words', () => {
    const found = detectionsOf(
      lines([
        [0, 'Turn with me to Isaiah 41'],
        [1_200, 'Turn with me to Isaiah 41, verse 7.', true],
        [2_800, 'Turn with me to Isaiah 41, verse 7. So the carpenter encouraged the goldsmith']
      ])
    )
    expect(show(found)).toEqual(['Isaiah 41:7'])
    expect(raisedAt.get(found[0]!)).toBe(2_800)
  })

  it('goes up when the words after it say the number again', () => {
    const found = detectionsOf(
      lines([
        [0, 'Turn with me to the prophet'],
        [1_200, 'Turn with me to Psalm 125, verse 2.', true],
        [2_900, 'Turn with me to Psalm 125, verse 2. Verse two or three'],
        [5_000, 'Turn with me to Psalm 125, verse 2. Verse two or three, verse two. They that trust in the Lord', true]
      ])
    )
    expect(show(found)).toEqual(['Psalms 125:2'])
    expect(raisedAt.get(found[0]!)).toBe(2_900)
  })

  it('reads "Isaiah 40 verse 3 Verse 31" as 40:31', () => {
    const found = show(
      detectionsOf(lines([[0, 'Isaiah 40 verse 3', true], [1_200, 'Isaiah 40 verse 3 One'], [1_800, 'Isaiah 40 verse 3 One James five'], [3_500, 'Isaiah 40 verse 3 Verse 31. James 5 16.', true]]))
    )
    expect(found).not.toContain('Isaiah 40:3')
    expect(found).toContain('Isaiah 40:31')
  })

  it('goes up with the next words that are not a number', () => {
    const found = detectionsOf(lines([[0, 'Turn with me to John 3:6.', true], [600, 'Turn with me to John 3:6. That which is born of the flesh']]))
    expect(show(found)).toEqual(['John 3:6'])
    expect(raisedAt.get(found[0]!)).toBe(600)
  })

  it('holds only a verse the words stop on, not a chapter said again after it', () => {
    const P = 'The Psalm, Psalm 114, verse 3 to 4, Psalm 114.'
    const found = detectionsOf(lines([[0, P, true], [500, `${P} One four verse three`]]))
    expect(show(found)).toEqual(['Psalms 114:3-4'])
    expect(raisedAt.get(found[0]!)).toBe(0)
  })
})

describe('a verse held while the screens move on', () => {
  // "Go on to verse 9" is done at once by the room's request; the 9 held for the words after it must not take back the "go back one verse" (12 Dec, spec 173).
  const asked = (moved: boolean): ReturnType<typeof detectionsOf> =>
    detectionsOf((d, wait) => {
      d.onFinalLine('Psalm 146 verses 6 to 10.')
      wait(2_000)
      d.onFinalLine('Psalm 146 verses 6 to 10. Go on to verse 9.')
      if (moved) d.screensMoved()
      wait(1_800)
      d.onFinalLine('Psalm 146 verses 6 to 10. Go on to verse 9. Go back one verse.')
    })

  it('goes to the panel only, overtaken', () => {
    const found = asked(true)
    expect(show(found)).toEqual(['Psalms 146:6-10', 'Psalms 146:9'])
    expect(found.map((d) => d.overtaken === true)).toEqual([false, true])
    expect(raisedAt.get(found[1]!)).toBe(3_800)
  })

  it('goes to the screens as before when nothing else moved them', () => {
    const found = asked(false)
    expect(show(found)).toEqual(['Psalms 146:6-10', 'Psalms 146:9'])
    expect(found.some((d) => d.overtaken)).toBe(false)
  })

  it('is not marked by a move made before it was held', () => {
    const found = detectionsOf((d, wait) => {
      d.onFinalLine('Psalm 146 verses 6 to 10.')
      d.screensMoved()
      wait(2_000)
      d.onFinalLine('Psalm 146 verses 6 to 10. Go on to verse 9.')
      wait(1_800)
      d.onFinalLine('Psalm 146 verses 6 to 10. Go on to verse 9. And the Lord.')
    })
    expect(found.some((d) => d.overtaken)).toBe(false)
  })
})
