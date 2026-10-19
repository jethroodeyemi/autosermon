/**
 * The session dialog's pickers list the whole library under its folders, A to
 * Z in each. They are built with one collator made once rather than one made
 * at every comparison, which on a library of thousands of songs took a
 * quarter of a second; the order has to be the one the library shows.
 */
import { describe, expect, it } from 'vitest'
import type { Folder, ServiceItem, Session } from '../../src/shared/types'
import { byName, folderTree } from '../../src/renderer/src/lib/folders'
import { itemOptions, triggerShown } from '../../src/renderer/src/screens/timer/SessionDialog'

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

  it('says what kind each item is when asked', () => {
    const options = itemOptions([item('p', 'Sermon', 'f1', 'presentation')], folders, (i) => i.kind)
    expect(options).toEqual([{ value: 'p', label: 'Sermon', group: 'Hymns', sub: 'presentation' }])
  })
})

describe('the session dialog’s Trigger fields beside a Songs list', () => {
  const session = (over: Partial<Session>): Session =>
    ({ id: 's', name: 'Praise', duration: 600, triggered: false, ...over }) as Session

  it('shows them with no list, and hides them once a list is chosen on a new session', () => {
    expect(triggerShown('', null)).toBe(true)
    expect(triggerShown('worship', null)).toBe(false)
  })

  it('keeps the trigger of a session that came with its list, while that list stays', () => {
    // As the importer and Build one from a playlist make them: editing the start time keeps both.
    const imported = session({ playlistId: 'worship', triggerItemId: 'song-1', triggerSlideIndex: 0 })
    expect(triggerShown('worship', imported)).toBe(true)
    expect(triggerShown('', imported)).toBe(true)
    // Another list chosen here: the follower finds the slide, so the trigger goes.
    expect(triggerShown('thanks', imported)).toBe(false)
  })

  it('hides them on a session with a list and no trigger', () => {
    expect(triggerShown('worship', session({ playlistId: 'worship', triggerItemId: null }))).toBe(false)
  })
})
