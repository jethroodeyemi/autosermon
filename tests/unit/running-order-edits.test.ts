/**
 * Dragging and removing rows of a running order that holds a song twice
 * (LibrarySidebar, orderEdits.ts): only the copy moved or taken out changes,
 * and the other copy stays where it was.
 */
import { describe, expect, it } from 'vitest'
import { carryKeys, entryKeys, moveEntries, removeEntries } from '../../src/renderer/src/screens/service/orderEdits'

// A welcome loop between songs, as a ProPresenter playlist brings it.
const ORDER = ['loop', 'songA', 'loop', 'songB']

describe('entryKeys', () => {
  it('keys the first copy by its id and later copies apart', () => {
    expect(entryKeys(ORDER)).toEqual(['loop', 'songA', 'loop#1', 'songB'])
    expect(entryKeys(['x', 'x', 'x'])).toEqual(['x', 'x#1', 'x#2'])
    expect(entryKeys([])).toEqual([])
  })
})

describe('removeEntries', () => {
  it('takes out the copy asked for and leaves the other', () => {
    const edit = removeEntries(ORDER, [2])
    expect(edit.itemIds).toEqual(['loop', 'songA', 'songB'])
    expect(edit.moved(0)).toBe(0)
    expect(edit.moved(2)).toBe(-1)
    expect(edit.moved(3)).toBe(2)
  })

  it('takes out several at once, ignoring places that are not entries', () => {
    expect(removeEntries(ORDER, [0, 3, 3, 9, -1]).itemIds).toEqual(['songA', 'loop'])
    expect(removeEntries(ORDER, []).itemIds).toEqual(ORDER)
  })
})

describe('moveEntries', () => {
  it('moves one copy above a row, keeping the other copy in place', () => {
    // The second loop, dragged above songA.
    const edit = moveEntries(ORDER, [2], 1, false)!
    expect(edit.itemIds).toEqual(['loop', 'loop', 'songA', 'songB'])
    expect(edit.moved(2)).toBe(1)
    expect(edit.moved(1)).toBe(2)
    expect(edit.moved(0)).toBe(0)
  })

  it('moves below a row when dropped on its lower half', () => {
    expect(moveEntries(ORDER, [0], 3, true)!.itemIds).toEqual(['songA', 'loop', 'songB', 'loop'])
  })

  it('moves picked rows together, in their order', () => {
    const edit = moveEntries(['a', 'b', 'c', 'd', 'e'], [4, 3], 0, false)!
    expect(edit.itemIds).toEqual(['d', 'e', 'a', 'b', 'c'])
    expect(edit.moved(3)).toBe(0)
    expect(edit.moved(4)).toBe(1)
    expect(edit.moved(0)).toBe(2)
  })

  it('puts rows at the end for a drop on the list itself', () => {
    expect(moveEntries(ORDER, [0], null, false)!.itemIds).toEqual(['songA', 'loop', 'songB', 'loop'])
  })

  it('does nothing for a drop on a row it carries, nothing carried, or no change', () => {
    expect(moveEntries(ORDER, [1, 2], 2, false)).toBeNull()
    expect(moveEntries(ORDER, [], 1, false)).toBeNull()
    expect(moveEntries(ORDER, [3], null, false)).toBeNull()
    expect(moveEntries(ORDER, [1], 2, false)).toBeNull()
  })
})

describe('carryKeys', () => {
  const atOf = new Map(entryKeys(ORDER).map((key, at) => [key, at]))

  it('carries picked rows to where a drag put them, the right copy included', () => {
    // songB dragged to the top: each picked row is still picked, by the same key.
    const edit = moveEntries(ORDER, [3], 0, false)!
    expect([...carryKeys(new Set(['songB', 'loop#1']), atOf, edit)]).toEqual(['songB', 'loop#1'])
    // The second loop dragged above the first: it is now keyed as the first copy.
    const swap = moveEntries(ORDER, [2], 0, false)!
    expect([...carryKeys(new Set(['loop#1']), atOf, swap)]).toEqual(['loop'])
  })

  it('drops a row taken out and keeps a set left empty as it is', () => {
    const edit = removeEntries(ORDER, [1])
    expect([...carryKeys(new Set(['songA', 'songB']), atOf, edit)]).toEqual(['songB'])
    const none = new Set<string>()
    expect(carryKeys(none, atOf, edit)).toBe(none)
  })
})
