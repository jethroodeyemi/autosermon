/**
 * The session dialog's one link, and its trigger.
 *
 * Its pickers list the whole library under its folders, A to
 * Z in each. They are built with one collator made once rather than one made
 * at every comparison, which on a library of thousands of songs took a
 * quarter of a second; the order has to be the one the library shows.
 */
import { describe, expect, it } from 'vitest'
import type { Folder, Playlist, ServiceItem } from '../../src/shared/types'
import { byName, folderTree } from '../../src/renderer/src/lib/folders'
import { itemOptions, linkChosen, linkOptions, linkValue, playlistOptions, triggerOptions } from '../../src/renderer/src/screens/schedule/SessionDialog'

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId }) as Folder
const item = (id: string, name: string, folderId: string | null = null, kind = 'song'): ServiceItem =>
  ({ id, name, folderId, kind, slides: [] }) as unknown as ServiceItem

const folders = [folder('f2', 'Sundays'), folder('f1', 'Hymns'), folder('f3', 'October', 'f2'), folder('f4', 'älter')]

const NAMES = ['Song 10', 'song 2', 'Song 1', 'Été', 'ete', 'Amazing Grace', 'amazing grace', 'Zion', 'Ångström', '10,000 Reasons', '9 Lives', 'b', 'B', 'Ä']

/** The order as it was worked out before: byName at each comparison, the folders by their place in the tree. */
const before = (items: ServiceItem[], all: Folder[]): string[] => {
  const order = folderTree([...all]).map((row) => row.folder.id)
  const rank = (id: string | null | undefined): number => {
    const i = id ? order.indexOf(id) : -1
    return i < 0 ? order.length : i
  }
  return [...items].sort((a, b) => rank(a.folderId) - rank(b.folderId) || byName(a.name, b.name)).map((i) => i.id)
}

describe('the session dialog’s item picker', () => {
  const where = [null, 'f1', 'f2', 'f3', 'f4', 'gone']
  const items = NAMES.flatMap((name, i) => where.map((f, j) => item(`i${i}-${j}`, name, f)))

  it('orders the items as the library does: folders as the tree lists them, A to Z in each', () => {
    expect(itemOptions(items, folders).map((o) => o.value)).toEqual(before(items, folders))
  })

  it('heads each item with its folder’s path, and an item in no folder, or a folder that is gone, under Other', () => {
    const options = itemOptions(items, folders)
    const group = (id: string): string | undefined => options.find((o) => o.value === id)?.group
    expect(group('i0-0')).toBe('Other')
    expect(group('i0-1')).toBe('Hymns')
    expect(group('i0-3')).toBe('Sundays / October')
    expect(group('i0-5')).toBe('Other')
  })

  it('says something of each item when asked', () => {
    const options = itemOptions([item('p', 'Sermon', 'f1', 'presentation')], folders, (i) => `${i.slides.length} slides`)
    expect(options).toEqual([{ value: 'p', label: 'Sermon', group: 'Hymns', sub: '0 slides' }])
  })
})

/*
 * One picker for what a session is linked to (22 Dec 2026). The session still
 * keeps a playlist and a presentation apart, and an older schedule can have
 * both, which stays as it is until something else is chosen.
 */
describe('what a session is linked to, in one picker', () => {
  const none = { playlistId: '', presentationId: '' }
  const lists = playlistOptions([{ id: 'pl', name: 'Sunday', itemIds: ['h', 'a', 'b'], separators: [{ id: 'h', name: 'Praise' }] }, { id: 'one', name: 'Evening', itemIds: ['a'] }] as Playlist[], [])
  const items = itemOptions([item('a', 'Amazing Grace', 'f1'), item('b', 'Firm Ground', 'f2', 'presentation')], folders)

  it('holds a playlist, a presentation or nothing, and gives back the same', () => {
    for (const link of [none, { playlistId: 'pl', presentationId: '' }, { playlistId: '', presentationId: 'a' }]) {
      expect(linkChosen(linkValue(link))).toEqual(link)
    }
    expect(linkValue(none)).toBe('')
  })

  it('takes the place of the other when one is chosen', () => {
    expect(linkChosen('item:b')).toEqual({ playlistId: '', presentationId: 'b' })
    expect(linkChosen('playlist:pl')).toEqual({ playlistId: 'pl', presentationId: '' })
  })

  it('lists the playlists, with how many are in each and no heading counted, then every presentation under its folder', () => {
    expect(linkOptions(lists, items, none)).toEqual([
      { value: 'playlist:pl', label: 'Sunday', group: 'Playlists', sub: '2 presentations' },
      { value: 'playlist:one', label: 'Evening', group: 'Playlists', sub: '1 presentation' },
      { value: 'item:a', label: 'Amazing Grace', group: 'Hymns' },
      { value: 'item:b', label: 'Firm Ground', group: 'Sundays' }
    ])
  })

  it('shows a pair from an older schedule as it is, and leaves it be until another is chosen', () => {
    const both = { playlistId: 'pl', presentationId: 'b' }
    expect(linkOptions(lists, items, both)[0]).toEqual({ value: linkValue(both), label: 'Sunday + Firm Ground', group: 'Linked now' })
    expect(linkChosen(linkValue(both)), 'chosen again, nothing changes').toBeNull()
  })

  it('puts what is linked first among the trigger’s presentations, each once', () => {
    expect(triggerOptions(items, []).map((o) => o.value)).toEqual(['a', 'b'])
    const options = triggerOptions(items, ['b', 'gone'])
    expect(options.map((o) => [o.value, o.group])).toEqual([
      ['b', 'Linked'],
      ['a', 'Hymns']
    ])
  })
})
