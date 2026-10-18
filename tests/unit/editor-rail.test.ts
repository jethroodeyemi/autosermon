import { describe, expect, it } from 'vitest'
import { AHEAD_PX, KEEP_PX, railNear, revealTo, sameKeys } from '../../src/renderer/src/overlays/editor/rail-view'

/** Rows of 100 px with no gap, from the top of the list. */
const rows = (n: number, offset = 0): Array<{ key: string; top: number; bottom: number }> =>
  Array.from({ length: n }, (_, i) => ({ key: `r${i}`, top: offset + i * 100, bottom: offset + i * 100 + 100 }))

describe('which rows of the editor rail draw their slide', () => {
  it('draws the rows in view and those within the band ahead, and no others', () => {
    // A 600 px view at the top of a 300-row list.
    const near = railNear({ top: 0, bottom: 600 }, rows(300), new Set())
    const last = Math.floor((600 + AHEAD_PX) / 100)
    expect([...near]).toEqual(Array.from({ length: last + 1 }, (_, i) => `r${i}`))
    expect(near.size).toBeLessThan(20)
  })

  it('keeps a row already drawn until it is well out of view, so scrolling back does not draw it again', () => {
    // Scrolled down 1000 px: row 0 now spans -1000..-900.
    const scrolled = rows(300, -1000)
    const fresh = railNear({ top: 0, bottom: 600 }, scrolled, new Set())
    expect(fresh.has('r0')).toBe(false)
    const kept = railNear({ top: 0, bottom: 600 }, scrolled, new Set(['r0', 'r5']))
    expect(kept.has('r0'), 'within KEEP_PX of the view').toBe(1000 - 100 <= KEEP_PX)
    expect(kept.has('r5')).toBe(true)
    // Far beyond the band, a drawn row goes.
    const far = railNear({ top: 0, bottom: 600 }, rows(300, -5000), new Set(['r0']))
    expect(far.has('r0')).toBe(false)
  })

  it('draws the rows around the slide being edited deep in a long deck', () => {
    const near = railNear({ top: 0, bottom: 600 }, rows(300, -20000), new Set())
    expect(near.has('r200')).toBe(true)
    expect(near.has('r203')).toBe(true)
    expect(near.has('r0')).toBe(false)
    expect(near.has('r299')).toBe(false)
  })

  it('sameKeys compares contents, not identity', () => {
    expect(sameKeys(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(true)
    expect(sameKeys(new Set(['a']), new Set(['a', 'b']))).toBe(false)
    expect(sameKeys(new Set(['a', 'c']), new Set(['a', 'b']))).toBe(false)
  })
})

describe('where the rail scrolls to show the slide being edited', () => {
  const list = { scrollTop: 0, clientHeight: 600 }

  it('centres the row when the editor opens', () => {
    // Slide 40 of a deck of 130 px rows.
    expect(revealTo(list, { top: 40 * 130, height: 130 }, true)).toBe(40 * 130 - (600 - 130) / 2)
  })

  it('never centres above the top of the list', () => {
    expect(revealTo(list, { top: 0, height: 130 }, true)).toBe(0)
    expect(revealTo(list, { top: 130, height: 130 }, true)).toBe(0)
  })

  it('after that, moves only as far as the nearest edge, and not at all for a row in view', () => {
    const at = { scrollTop: 1000, clientHeight: 600 }
    expect(revealTo(at, { top: 1200, height: 130 }, false)).toBeNull()
    // Below the view: its bottom just inside the bottom edge.
    expect(revealTo(at, { top: 1550, height: 130 }, false)).toBe(1550 + 130 - 600 + 8)
    // Above the view: its top just inside the top edge.
    expect(revealTo(at, { top: 900, height: 130 }, false)).toBe(892)
    expect(revealTo({ scrollTop: 4, clientHeight: 600 }, { top: 0, height: 130 }, false)).toBe(0)
  })
})
