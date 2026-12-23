/**
 * One change made to several library items (Move to folder, Type, Theme):
 * only the items it changes are saved, all of them in one call.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceItem } from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'
import { sameItem, updateItemsWith } from '../../src/renderer/src/screens/service/itemEdits'
import { CARD_FRAME, deckScale, deckSized } from '../../src/renderer/src/screens/service/deckSize'

const item = (id: string, folderId: string, kind: ServiceItem['kind'] = 'song'): ServiceItem => ({
  id,
  kind,
  name: `item ${id}`,
  color: '#fff',
  folderId,
  slides: [],
  tags: [],
  createdAt: 1,
  updatedAt: 1
})

describe('sameItem', () => {
  it('is true for a copy with every field the same, and false when one differs', () => {
    const a = item('a', 'f1')
    expect(sameItem(a, a)).toBe(true)
    expect(sameItem(a, { ...a })).toBe(true)
    expect(sameItem(a, { ...a, folderId: 'f2' })).toBe(false)
    expect(sameItem(a, { ...a, artist: 'artist one' })).toBe(false)
  })
})

describe('updateItemsWith', () => {
  let calls: string[][]
  let started: number
  let release: () => void
  let gate: Promise<void>

  beforeEach(() => {
    calls = []
    started = 0
    gate = new Promise((resolve) => (release = resolve))
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'library:saveItems': async (items: ServiceItem[]) => {
          started += 1
          // Held, so the window is seen showing the change before main answers.
          await gate
          calls.push(items.map((it) => it.id))
          return items
        }
      }
    }
    useStore.setState({ items: [item('a', 'f1'), item('b', 'f2'), item('c', 'f1', 'presentation')] })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('saves only the items the change changes, in one call', async () => {
    const done = updateItemsWith(['a', 'b', 'c', 'missing'], (it) => (it.folderId === 'f2' ? it : { ...it, folderId: 'f2' }))
    // One save asked for, and the window shows them moved before it is answered.
    expect(started).toBe(1)
    expect(useStore.getState().items.map((i) => i.folderId)).toEqual(['f2', 'f2', 'f2'])
    release()
    expect(await done).toEqual(['a', 'c'])
    expect(calls).toEqual([['a', 'c']])
  })

  it('writes nothing when the change leaves every item as it was', async () => {
    const before = useStore.getState().items
    release()
    expect(await updateItemsWith(['a', 'b'], (it) => ({ ...it }))).toEqual([])
    expect(started).toBe(0)
    expect(useStore.getState().items).toBe(before)
  })

  it('shows every change in one store update, stamped and with the rest kept as they were', async () => {
    const before = useStore.getState().items
    let updates = 0
    const off = useStore.subscribe(() => (updates += 1))
    const done = updateItemsWith(['a', 'b', 'c'], (it) => (it.folderId === 'f3' ? it : { ...it, folderId: 'f3' }))
    off()
    expect(updates).toBe(1)
    const after = useStore.getState().items
    expect(after.map((i) => i.folderId)).toEqual(['f3', 'f3', 'f3'])
    expect(after.every((i) => i.updatedAt > 1)).toBe(true)
    release()
    await done
    // Only what changed is a new object.
    const kept = updateItemsWith(['a', 'b'], (it) => (it.id === 'a' ? { ...it, name: 'item one' } : it))
    expect(useStore.getState().items[1]).toBe(after[1])
    expect(useStore.getState().items[0]).not.toBe(before[0])
    await kept
  })

  it('saves an item named twice once', async () => {
    release()
    expect(await updateItemsWith(['c', 'c'], (it) => (it.kind === 'song' ? it : { ...it, kind: 'song' }))).toEqual(['c'])
    expect(started).toBe(1)
    expect(calls).toEqual([['c']])
  })

  it('takes back what the library would not save, and leaves alone an item changed again since', async () => {
    const w = (globalThis as unknown as { window: { autosermon: Record<string, unknown> } }).window
    w.autosermon['library:saveItems'] = async () => {
      await gate
      throw new Error('The disk is full.')
    }
    const before = useStore.getState().items
    const failed = updateItemsWith(['a', 'b'], (it) => ({ ...it, folderId: 'f3' }))
    expect(useStore.getState().items.map((i) => i.folderId)).toEqual(['f3', 'f3', 'f1'])
    // Changed again while the first save is still out: this one is the newer.
    const newer = { ...useStore.getState().items[1], name: 'item two' }
    useStore.setState((st) => ({ items: st.items.map((i) => (i.id === 'b' ? newer : i)) }))
    release()
    await expect(failed).rejects.toThrow('The disk is full.')
    expect(useStore.getState().items[0]).toBe(before[0])
    expect(useStore.getState().items[1]).toBe(newer)
  })

  it('shows an item as the library has it when saving the one item fails', async () => {
    const w = (globalThis as unknown as { window: { autosermon: Record<string, unknown> } }).window
    w.autosermon['library:saveItem'] = async () => {
      throw new Error('The disk is full.')
    }
    const before = useStore.getState().items
    const failed = useStore.getState().updateItem('a', (it) => ({ ...it, name: 'item one' }))
    expect(useStore.getState().items[0].name).toBe('item one')
    await expect(failed).rejects.toThrow('The disk is full.')
    expect(useStore.getState().items[0]).toBe(before[0])
  })

  it('leaves alone, in the store action, an item handed back as it was given', async () => {
    release()
    const saved = await useStore.getState().updateItems(['a', 'b'], (it) => (it.id === 'a' ? { ...it, name: 'item one' } : it))
    expect(saved.map((it) => it.id)).toEqual(['a'])
    expect(calls).toEqual([['a']])
    expect(await useStore.getState().updateItems(['a', 'b'], (it) => it)).toEqual([])
    expect(started).toBe(1)
  })
})

describe('deckSized', () => {
  it('is the length itself until the Size slider sets a scale', () => {
    expect(deckSized(198, 2)).toBe('calc(198px * var(--deck-k, 1) + 2px)')
    expect(deckSized(111.375)).toBe('calc(111.375px * var(--deck-k, 1) + 0px)')
  })

  it('scales the picture so the card, frame and all, comes out the width the thumb is at', () => {
    const k = deckScale(300, 200)
    expect((200 - CARD_FRAME) * k + CARD_FRAME).toBeCloseTo(300, 9)
    expect(deckScale(200, 200)).toBe(1)
  })
})
