/**
 * What an output window fetches again when the library changes, and what it
 * keeps. See src/renderer/src/components/slide/outputLooks.ts.
 */
import { describe, expect, it } from 'vitest'
import { keepNames, keepSame, looksChanged, markNames, namesItems, type NamesDue } from '@/components/slide/outputLooks'

describe('looksChanged', () => {
  it('fetches on a change that does not say what changed', () => {
    expect(looksChanged(undefined, false)).toBe(true)
    expect(looksChanged(undefined, true)).toBe(true)
  })

  it('fetches on layouts, themes or stage layouts in every window', () => {
    for (const c of ['layouts', 'themes', 'stageLayouts'] as const) {
      expect(looksChanged([c], false)).toBe(true)
      expect(looksChanged(['playlists', c], true)).toBe(true)
    }
  })

  it('fetches on a song save only in a stage window, which shows item names', () => {
    expect(looksChanged(['items'], false)).toBe(false)
    expect(looksChanged(['items'], true)).toBe(true)
  })

  it('leaves everything else alone', () => {
    expect(looksChanged(['playlists', 'folders', 'media'], false)).toBe(false)
    expect(looksChanged(['playlists', 'media'], true)).toBe(false)
    expect(looksChanged([], true)).toBe(false)
  })

  it('names the items when a change says so or says nothing', () => {
    expect(namesItems(['items'])).toBe(true)
    expect(namesItems(undefined)).toBe(true)
    expect(namesItems(['playlists'])).toBe(false)
  })
})

describe('keepSame', () => {
  const a = { id: 'a', name: 'Lower third', rect: { x: 0, y: 70 } }
  const b = { id: 'b', name: 'Full screen', rect: { x: 0, y: 0 } }

  it('keeps the held list when nothing changed', () => {
    const was = [a, b]
    const next = JSON.parse(JSON.stringify(was)) as typeof was
    expect(keepSame(was, next)).toBe(was)
  })

  it('keeps each unchanged entry and takes the changed one', () => {
    const was = [a, b]
    const edited = { ...b, rect: { x: 0, y: 10 } }
    const out = keepSame(was, [JSON.parse(JSON.stringify(a)), edited])
    expect(out).not.toBe(was)
    expect(out[0]).toBe(a)
    expect(out[1]).toBe(edited)
  })

  it('follows a new order, an addition and a removal', () => {
    const c = { id: 'c', name: 'New', rect: { x: 1, y: 1 } }
    const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T
    const reordered = keepSame([a, b], [copy(b), copy(a)])
    expect(reordered[0]).toBe(b)
    expect(reordered[1]).toBe(a)
    const added = keepSame([a, b], [copy(a), copy(b), c])
    expect(added).toHaveLength(3)
    expect(added[0]).toBe(a)
    expect(added[2]).toBe(c)
    const removed = keepSame([a, b], [copy(a)])
    expect(removed).toEqual([a])
    expect(removed[0]).toBe(a)
  })
})

describe('keepNames', () => {
  it('keeps the held map when every name is the same', () => {
    const was = new Map([
      ['1', 'Amazing Grace'],
      ['2', 'How Great Thou Art']
    ])
    expect(keepNames(was, { 1: 'Amazing Grace', 2: 'How Great Thou Art' })).toBe(was)
  })

  it('takes a rename, an addition and a removal', () => {
    const was = new Map([
      ['1', 'Amazing Grace'],
      ['2', 'How Great Thou Art']
    ])
    expect(keepNames(was, { 1: 'Amazing grace (my chains)', 2: 'How Great Thou Art' }).get('1')).toBe(
      'Amazing grace (my chains)'
    )
    expect(keepNames(was, { 1: 'Amazing Grace', 2: 'How Great Thou Art', 3: 'Oceans' }).size).toBe(3)
    const removed = keepNames(was, { 1: 'Amazing Grace' })
    expect(removed).not.toBe(was)
    expect(removed.has('2')).toBe(false)
  })
})

describe('keepNames with the ids asked for', () => {
  const held = new Map([
    ['1', 'Song A'],
    ['2', 'Song B']
  ])

  it('merges the names asked for into the held ones', () => {
    const out = keepNames(held, { 2: 'Song B renamed' }, ['2'])
    expect([...out]).toEqual([
      ['1', 'Song A'],
      ['2', 'Song B renamed']
    ])
    expect(keepNames(held, { 3: 'Song C' }, ['3']).get('3')).toBe('Song C')
  })

  it('drops an asked item that has no name: it is gone from the library', () => {
    const out = keepNames(held, {}, ['1'])
    expect(out.has('1')).toBe(false)
    expect(out.get('2')).toBe('Song B')
  })

  it('keeps the held map when the asked names are as held', () => {
    expect(keepNames(held, { 1: 'Song A' }, ['1'])).toBe(held)
    expect(keepNames(held, {}, ['9'])).toBe(held)
    expect(keepNames(held, {}, [])).toBe(held)
  })
})

describe('markNames', () => {
  const none: NamesDue = new Set()

  it('adds the items a change names, as a new value', () => {
    const due = markNames(none, ['items'], ['a', 'b'])
    expect(due).not.toBe(none)
    expect(due !== 'all' && [...due]).toEqual(['a', 'b'])
  })

  it('wants every name when a change does not say which items, or says nothing', () => {
    expect(markNames(none, ['items'], null)).toBe('all')
    expect(markNames(none, ['items'], undefined)).toBe('all')
    expect(markNames(none, undefined, ['a'])).toBe('all')
    expect(markNames('all', ['items'], ['a'])).toBe('all')
  })

  it('leaves what is due as it was for a change that names no items, or none new', () => {
    const due = markNames(none, ['items'], ['a'])
    expect(markNames(due, ['themes'], undefined)).toBe(due)
    expect(markNames(due, ['items'], ['a'])).toBe(due)
  })

  it('wants every name past a few hundred', () => {
    const many = Array.from({ length: 501 }, (_, i) => `id-${i}`)
    expect(markNames(none, ['items'], many)).toBe('all')
  })
})
