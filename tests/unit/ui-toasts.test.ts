/**
 * What the toast stack holds: the same words said again count up on the toast
 * already up, and the stack keeps a bounded number.
 * See src/renderer/src/components/ui/toasts.ts.
 */
import { describe, expect, it } from 'vitest'
import { TOAST_HELD, addToast, type Toast } from '@/components/ui/toasts'

describe('addToast', () => {
  it('adds new words as the newest toast', () => {
    const one = addToast([], 'info', 'Slide copied', 'a')
    const two = addToast(one, 'error', 'Could not import file one', 'b')
    expect(two.map((t) => [t.id, t.message, t.count])).toEqual([
      ['a', 'Slide copied', 1],
      ['b', 'Could not import file one', 1]
    ])
  })

  it('counts the same words up on the toast already held, and makes it the newest', () => {
    let held: Toast[] = []
    held = addToast(held, 'info', 'Nothing to paste', 'a')
    held = addToast(held, 'info', 'Slide copied', 'b')
    held = addToast(held, 'info', 'Nothing to paste', 'c')
    expect(held.map((t) => [t.id, t.message, t.count])).toEqual([
      ['b', 'Slide copied', 1],
      ['a', 'Nothing to paste', 2]
    ])
  })

  it('keeps the same words at another level apart', () => {
    const held = addToast(addToast([], 'info', 'Saved', 'a'), 'error', 'Saved', 'b')
    expect(held).toHaveLength(2)
  })

  it('leaves the list it was given as it was', () => {
    const before = addToast([], 'info', 'Saved', 'a')
    const copy = JSON.parse(JSON.stringify(before))
    addToast(before, 'info', 'Saved', 'b')
    expect(before).toEqual(copy)
  })

  it('holds at most TOAST_HELD, dropping the oldest', () => {
    let held: Toast[] = []
    for (let i = 0; i < TOAST_HELD + 30; i++) held = addToast(held, 'error', `Could not import file ${i}`, `id${i}`)
    expect(held).toHaveLength(TOAST_HELD)
    expect(held[0].id).toBe('id30')
    expect(held[held.length - 1].id).toBe(`id${TOAST_HELD + 29}`)
  })
})
