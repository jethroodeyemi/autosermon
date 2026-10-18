/**
 * Taking the library's changes into the window without drawing it all again.
 *
 * Everything main sends is a copy, and every copy is a new object. Adopting
 * them as they came drew every slide card of the open deck again a fifth of a
 * second after each save, and deleting a song read the whole library again —
 * every song, sent across a second time — though main's own announcement of
 * the change was already on its way. What is pinned here:
 *
 *  - a record the same in content stays the object held; a changed item keeps
 *    the slides that did not change;
 *  - a named refresh, and the full one, keep every unchanged item, playlist
 *    and list as it was;
 *  - a delete does not read the library again, and keeps the playlists that
 *    did not hold what was deleted;
 *  - several deletes go out together, and one that fails leaves the rest done;
 *  - a burst of media changes reads the media list once, not once per file.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MediaAsset, Playlist, ServiceItem, Slide } from '../../src/shared/types'
import { sameValue, shareItem, shareItems, shareList } from '../../src/renderer/src/lib/share'
import { useStore } from '../../src/renderer/src/store'

const slide = (id: string, text: string): Slide =>
  ({
    id,
    kind: 'text',
    background: { type: 'color', color: '#000' },
    layers: [{ id: `${id}-t`, kind: 'text', text, box: { x: 0, y: 0, w: 1, h: 1 } }],
    transition: { type: 'cut', duration: 0 }
  }) as unknown as Slide

const item = (id: string, texts: string[], updatedAt = 1): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#fff',
  slides: texts.map((t, i) => slide(`${id}-${i}`, t)),
  tags: [],
  createdAt: 1,
  updatedAt
})

const playlist = (id: string, itemIds: string[]): Playlist => ({ id, name: id, itemIds }) as Playlist

/** What a reply over IPC is: the same data, every object new. */
const copy = <T>(value: T): T => structuredClone(value)

describe('sharing what did not change', () => {
  it('treats a key missing on one side and undefined on the other as the same', () => {
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false)
  })

  it('keeps the slides that did not change, and the item itself when only its save time differs', () => {
    const held = item('a', ['one', 'two', 'three'])
    const edited = copy(held)
    edited.slides[1] = slide('a-1', 'TWO')
    edited.updatedAt = 2
    const kept = shareItem(held, edited)
    expect(kept).not.toBe(held)
    expect(kept.slides[0]).toBe(held.slides[0])
    expect(kept.slides[1]).not.toBe(held.slides[1])
    expect(kept.slides[2]).toBe(held.slides[2])
    expect(kept.updatedAt).toBe(2)

    const restamped = { ...copy(held), updatedAt: 9 }
    expect(shareItem(held, restamped)).toBe(held)
  })

  it('gives back the held list when nothing in it changed, and a new one keeping the rest when one did', () => {
    const held = [playlist('p', ['a']), playlist('q', ['b'])]
    expect(shareList(held, copy(held))).toBe(held)
    const changed = copy(held)
    changed[1]!.itemIds.push('c')
    const kept = shareList(held, changed)
    expect(kept).not.toBe(held)
    expect(kept[0]).toBe(held[0])
    expect(kept[1]).toEqual(changed[1])

    const items = [item('a', ['x']), item('b', ['y'])]
    expect(shareItems(items, copy(items))).toBe(items)
  })
})

describe('the store taking the library in', () => {
  let calls: string[]
  let parts: (collections: string[], ids: string[] | null) => unknown
  let deleteItem: (id: string) => Promise<void>

  beforeEach(() => {
    calls = []
    parts = () => ({})
    deleteItem = async () => undefined
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'library:parts': async (collections: string[], ids: string[] | null) => {
          calls.push(`parts:${collections.join(',')}`)
          return parts(collections, ids)
        },
        'library:snapshot': async () => {
          calls.push('snapshot')
          const st = useStore.getState()
          return copy({
            items: st.items,
            playlists: st.playlists,
            folders: st.folders,
            themes: st.themes,
            templates: st.templates,
            schedules: st.schedules,
            layouts: st.layouts,
            media: st.media,
            mediaFolders: st.mediaFolders,
            props: st.props,
            messages: st.messages,
            messageThemes: st.messageThemes,
            stageLayouts: st.stageLayouts,
            playlistFolders: st.playlistFolders,
            deleted: st.deleted
          })
        },
        'library:deleteItem': (id: string) => {
          calls.push(`delete:${id}`)
          return deleteItem(id)
        }
      }
    }
    useStore.setState({
      ready: true,
      items: [item('a', ['one', 'two']), item('b', ['three', 'four']), item('c', ['five'])],
      playlists: [playlist('p', ['a', 'b']), playlist('q', ['c'])],
      activeItemId: 'a'
    })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('keeps every item and playlist that did not change on a named refresh', async () => {
    const before = useStore.getState()
    const b = copy(before.items[1]!)
    b.slides[1] = slide('b-1', 'FOUR')
    parts = () => ({ itemOrder: ['a', 'b', 'c'], changedItems: [b], playlists: copy(before.playlists) })
    await useStore.getState().refreshLibrary(['items', 'playlists'], ['b'])
    const after = useStore.getState()
    expect(after.items[0]).toBe(before.items[0])
    expect(after.items[2]).toBe(before.items[2])
    expect(after.items[1]!.slides[0], 'the slide that did not change').toBe(before.items[1]!.slides[0])
    expect(after.items[1]!.slides[1]).not.toBe(before.items[1]!.slides[1])
    expect(after.playlists).toBe(before.playlists)
  })

  it('keeps everything as it was when the whole library is read again unchanged', async () => {
    const before = useStore.getState()
    await useStore.getState().refreshLibrary()
    const after = useStore.getState()
    expect(calls).toEqual(['snapshot'])
    expect(after.items).toBe(before.items)
    expect(after.playlists).toBe(before.playlists)
  })

  it('does not read the library again after a delete, and keeps the playlists that did not hold it', async () => {
    const before = useStore.getState()
    await useStore.getState().deleteItem('c')
    const after = useStore.getState()
    expect(calls).toEqual(['delete:c'])
    expect(after.items.map((i) => i.id)).toEqual(['a', 'b'])
    expect(after.items[0]).toBe(before.items[0])
    expect(after.playlists[0]).toBe(before.playlists[0])
    expect(after.playlists[1]!.itemIds).toEqual([])
  })

  it('sends several deletes together, and keeps the ones that went when one fails', async () => {
    const answers: Array<() => void> = []
    deleteItem = (id) =>
      new Promise<void>((resolve, reject) => {
        answers.push(() => (id === 'b' ? reject(new Error('locked')) : resolve()))
      })
    const done = useStore.getState().deleteItems(['a', 'b', 'c'])
    await Promise.resolve()
    expect(calls, 'every delete is sent before the first is answered').toEqual(['delete:a', 'delete:b', 'delete:c'])
    for (const answer of answers) answer()
    await expect(done).rejects.toThrow('locked')
    const after = useStore.getState()
    expect(after.items.map((i) => i.id)).toEqual(['b'])
    expect(calls.includes('snapshot')).toBe(false)
  })

  it('reads the media once for a burst of media changes, and a caller still sees its own change', async () => {
    const asset = (id: string): MediaAsset => ({ id, name: id, kind: 'image', file: `${id}.png` }) as unknown as MediaAsset
    const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))
    useStore.setState({ media: [] })
    let mainMedia = [asset('m1')]
    const answers: Array<() => void> = []
    parts = () => {
      const now = copy(mainMedia)
      return new Promise((resolve) => answers.push(() => resolve({ media: now })))
    }
    const store = useStore.getState()
    const burst = [store.refreshLibrary(['media']), store.refreshLibrary(['media']), store.refreshLibrary(['media'])]
    await settle()
    expect(calls, 'three asks in one go are one read').toEqual(['parts:media'])

    // A change made while that read is on its way: its caller's refresh must not share it.
    mainMedia = [asset('m1'), asset('m2')]
    const mine = store.refreshLibrary(['media'])
    const later = [store.refreshLibrary(['media']), store.refreshLibrary(['media'])]
    await settle()
    expect(calls, 'nothing more is sent while a read is on its way').toEqual(['parts:media'])
    answers.shift()!()
    await Promise.all(burst)
    expect(useStore.getState().media.map((m) => m.id)).toEqual(['m1'])

    await settle()
    expect(calls, 'the asks heard meanwhile share one more read').toEqual(['parts:media', 'parts:media'])
    answers.shift()!()
    await Promise.all([mine, ...later])
    expect(useStore.getState().media.map((m) => m.id)).toEqual(['m1', 'm2'])
    expect(calls).toHaveLength(2)
  })
})
