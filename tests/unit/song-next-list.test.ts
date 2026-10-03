/**
 * The next item's list, searched from an item that has none and does not sing.
 *
 * On 27 Sep the room began the thanksgiving set during the Father's Blessing,
 * an item with no list of its own, so the follower searched the service's list
 * (the opening worship) and none of the songs being sung were on it. Each rule
 * of `nextListFor` is one row here.
 */
import { describe, expect, it } from 'vitest'
import { SongEntry, SongIndex, nextListFor, shouldFollow } from '../../src/main/services/director/songs'
import type { ServiceItem, Session } from '../../src/shared/types'

type Item = Pick<Session, 'kind' | 'playlistId'>
const WORSHIP = 'worship-list'
const THANKS = 'thanksgiving-list'

/** The 27 Sep sheet, from the sermon on. */
const sheet = (): Item[] => [
  { kind: 'praise', playlistId: WORSHIP },
  { kind: 'word', playlistId: null },
  { kind: 'other', playlistId: null },
  { kind: 'thanksgiving', playlistId: THANKS },
  { kind: 'closing', playlistId: null }
]

describe('nextListFor', () => {
  it("gives the Father's Blessing the thanksgiving's list", () => {
    expect(nextListFor(sheet(), 2, WORSHIP)).toBe(THANKS)
  })

  it.each([
    ['the sermon, two items before the thanksgiving', 1],
    ['an item that names its own list', 0],
    ['an item that sings', 3],
    ['the last item', 4],
    ['no item at all', 7],
    ['before the service is placed', -1]
  ])('gives nothing to %s', (_, index) => {
    expect(nextListFor(sheet(), index, WORSHIP)).toBeNull()
  })

  it('gives nothing when the next item names no list, or does not sing', () => {
    const items = sheet()
    items[3] = { kind: 'thanksgiving', playlistId: null }
    expect(nextListFor(items, 2, WORSHIP)).toBeNull()
    items[3] = { kind: 'closing', playlistId: THANKS }
    expect(nextListFor(items, 2, WORSHIP)).toBeNull()
  })

  it("gives nothing when the next item's list is the service's, which is searched already", () => {
    const items = sheet()
    items[3] = { kind: 'thanksgiving', playlistId: WORSHIP }
    expect(nextListFor(items, 2, WORSHIP)).toBeNull()
  })

  it('gives a list with no service list at all', () => {
    expect(nextListFor(sheet(), 2, null)).toBe(THANKS)
  })
})

const song = (id: string, lines: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: lines.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: 't', kind: 'text', text }] }))
  }) as unknown as ServiceItem

describe('searching the two lists together', () => {
  const worship = [song('Worthy Of It All', ['All the saints and angels', 'They bow before Your throne'])]
  const thanks = [
    song('Oluwa e tobi', [
      'Great are you Lord\nThe Universe Declares Your Majesty',
      'Demons tremble at the mention of your name\nMountains crumble at the sound of your voice'
    ])
  ]
  // s16 at 6934 s, as the app heard it.
  const heard = 'People strangle out of dimension of your game. must crumble by the sound of your voice.'

  it('finds a thanksgiving song the service list cannot', () => {
    // The service's list alone has nothing worth following in the line.
    const alone = new SongIndex(worship).match(heard, null)
    expect(alone === null || !shouldFollow(alone, false, true)).toBe(true)
    const both = new SongIndex([...worship, ...thanks]).match(heard, null)
    expect(both?.itemId).toBe('Oluwa e tobi')
    expect(shouldFollow(both, false, true)).toBe(true)
  })

  it('still asks the entry bar before anything goes up', () => {
    // Two word pairs over a third of the line: a match, not an entry.
    const both = new SongIndex([...worship, ...thanks]).match(heard, null)!
    expect(new SongEntry().observe(both.itemId, 0, true, both.fresh, both.cover, both.hits, 0.9)).toBe(false)
  })
})
