/**
 * Next and Previous along a playlist's running order, as ProPresenter does it.
 *
 * A running order holds headings as well as items, and can hold an item twice.
 * What is pinned here:
 *
 *  - a heading is passed over: Next at the end of the song before one stopped
 *    dead, and a heading at the top opened an empty deck;
 *  - an item the open playlist does not hold stays within itself: Next on its
 *    last slide put the first song of the running order up;
 *  - an item just opened, with nothing up, starts from its selected slide:
 *    Next skipped its first verse, and Previous put up the item before;
 *  - a copy of an item steps on from where that copy is, not the first copy;
 *  - deleting the open item opens the next in the list shown, not the first
 *    item of the whole library;
 *  - the phone remote's Next at an item's end rolls on as Next does here;
 *  - a slide the remote put up by its place in the song order is found by id;
 *  - a duplicate goes after the copy the operator is on.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Folder, Playlist, ProgramContent, ServiceItem, Slide } from '../../src/shared/types'
import { entryAt, firstItemOf, itemLookup, stepEntry } from '../../src/renderer/src/lib/runningOrder'
import { liveSlideIndex, programSlideIndex } from '../../src/renderer/src/lib/live'
import { remoteRoll, useStore } from '../../src/renderer/src/store'

const slide = (id: string): Slide =>
  ({
    id,
    kind: 'text',
    background: { type: 'color', color: '#000' },
    layers: [],
    transition: { type: 'cut', duration: 0 }
  }) as unknown as Slide

const item = (id: string, slides: number, folderId?: string): ServiceItem => ({
  id,
  kind: 'song',
  name: id,
  color: '#fff',
  slides: Array.from({ length: slides }, (_, i) => slide(`${id}-${i}`)),
  tags: [],
  createdAt: 1,
  updatedAt: 1,
  ...(folderId ? { folderId } : {})
})

const playlist = (id: string, itemIds: string[]): Playlist => ({ id, name: id, itemIds }) as Playlist

const ITEMS = [item('a', 3, 'f'), item('b', 2, 'f'), item('c', 2, 'f'), item('blank', 1), item('empty', 0), item('loose', 2)]

describe('the running order helpers', () => {
  const lookup = itemLookup(ITEMS)

  it('takes the first entry that is an item, past headings', () => {
    expect(firstItemOf(playlist('p', ['sep1', 'sep2', 'b', 'a']), lookup)).toEqual({ id: 'b', at: 2 })
    expect(firstItemOf(playlist('p', ['sep1']), lookup)).toBeNull()
    expect(firstItemOf(null, lookup)).toBeNull()
  })

  it('finds the copy at or nearest the place it was, else the first', () => {
    const order = playlist('p', ['blank', 'a', 'blank', 'b'])
    expect(entryAt(order, 'blank', 2)).toBe(2)
    expect(entryAt(order, 'blank', 3), 'a row taken out above it').toBe(2)
    expect(entryAt(order, 'blank')).toBe(0)
    expect(entryAt(order, 'loose', 1)).toBe(-1)
  })

  it('steps over headings, deleted items and items with no slides', () => {
    const order = playlist('p', ['a', 'sep', 'gone', 'empty', 'b'])
    expect(stepEntry(order, lookup, 0, 1)).toMatchObject({ item: { id: 'b' }, at: 4 })
    expect(stepEntry(order, lookup, 4, -1)).toMatchObject({ item: { id: 'a' }, at: 0 })
    expect(stepEntry(order, lookup, 4, 1)).toBeNull()
    expect(stepEntry(order, lookup, 0, -1)).toBeNull()
  })
})

describe('Next and Previous in the store', () => {
  let shown: string[] = []

  const up = (): string | null => {
    const content = useStore.getState().program.content
    return content?.type === 'slide' ? `${content.itemId}:${content.slideIndex}` : null
  }

  /** The screens as main would report them back after a show or a clear. */
  const report = (content: ProgramContent | null): void =>
    useStore.getState().handleEvent({ type: 'program:state', state: { ...useStore.getState().program, content } })

  beforeEach(() => {
    shown = []
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'program:show': async (content: ProgramContent) => {
          if (content.type === 'slide') shown.push(`${content.itemId}:${content.slideIndex}`)
          report(content)
        },
        'program:clearSlide': async () => report(null),
        'library:deleteItem': async () => undefined
      }
    }
    report(null)
    useStore.setState({
      items: ITEMS,
      playlists: [playlist('p', ['sep1', 'a', 'sep2', 'b']), playlist('r', ['blank', 'a', 'blank', 'b'])],
      folders: [{ id: 'f', name: 'Songs' } as Folder],
      activePlaylistId: null,
      activeItemId: null,
      activeEntry: null,
      cued: false,
      selectedSlideIndex: 0,
      liveKey: null,
      libraryView: { kind: 'playlist' }
    })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('opens the first song of a playlist that starts with a heading', () => {
    useStore.getState().setActivePlaylist('p')
    expect(useStore.getState()).toMatchObject({ activeItemId: 'a', activeEntry: 1 })
  })

  it('puts up the first slide of an item just opened, and Previous does nothing before it', async () => {
    useStore.getState().setActivePlaylist('p')
    await useStore.getState().prevSlide()
    expect(shown).toEqual([])
    await useStore.getState().nextSlide()
    await useStore.getState().nextSlide()
    expect(shown).toEqual(['a:0', 'a:1'])
  })

  it('puts up the slide picked from search on the first Next', async () => {
    useStore.getState().revealItem('a', 2)
    await useStore.getState().nextSlide()
    expect(shown).toEqual(['a:2'])
  })

  it('goes on from the slide that was up after the slide layer is cleared', async () => {
    useStore.getState().setActivePlaylist('p')
    await useStore.getState().goLiveSlide('a', 1)
    await useStore.getState().clearSlide()
    await useStore.getState().nextSlide()
    expect(shown).toEqual(['a:1', 'a:2'])
  })

  it('steps over a heading both ways', async () => {
    useStore.getState().setActivePlaylist('p')
    await useStore.getState().goLiveSlide('a', 2)
    await useStore.getState().nextSlide()
    expect(up()).toBe('b:0')
    expect(useStore.getState()).toMatchObject({ activeItemId: 'b', activeEntry: 3 })
    await useStore.getState().prevSlide()
    expect(up()).toBe('a:2')
  })

  it('stays within an item the open playlist does not hold', async () => {
    useStore.getState().setActivePlaylist('p')
    useStore.getState().revealItem('loose', 0)
    await useStore.getState().goLiveSlide('loose', 1)
    await useStore.getState().nextSlide()
    expect(up()).toBe('loose:1')
    await useStore.getState().goLiveSlide('loose', 0)
    await useStore.getState().prevSlide()
    expect(up()).toBe('loose:0')
  })

  it('steps on from the copy of an item the operator is on', async () => {
    useStore.getState().setActivePlaylist('r')
    useStore.getState().setActiveItem('blank', 2)
    await useStore.getState().nextSlide()
    expect(up()).toBe('blank:0')
    await useStore.getState().nextSlide()
    expect(up(), 'the song after the second Blank, not the one after the first').toBe('b:0')
    await useStore.getState().prevSlide()
    expect(up()).toBe('blank:0')
    expect(useStore.getState().activeEntry).toBe(2)
    await useStore.getState().prevSlide()
    expect(up()).toBe('a:2')
  })

  it('opens the next item of the playlist shown when the open one is deleted, else the one before', async () => {
    useStore.setState({ playlists: [playlist('p', ['a', 'sep', 'b', 'c'])] })
    useStore.getState().setActivePlaylist('p')
    useStore.getState().setActiveItem('b')
    await useStore.getState().deleteItem('b')
    expect(useStore.getState().activeItemId).toBe('c')
    await useStore.getState().deleteItem('c')
    expect(useStore.getState().activeItemId).toBe('a')
    await useStore.getState().deleteItem('a')
    expect(useStore.getState().activeItemId).toBeNull()
  })

  it('opens the next item of the folder shown, and nothing when no list shows the open item', async () => {
    useStore.setState({ libraryView: { kind: 'folder', id: 'f' }, activeItemId: 'a' })
    await useStore.getState().deleteItems(['a', 'b'])
    expect(useStore.getState().activeItemId).toBe('c')
    useStore.setState({ libraryView: { kind: 'none' }, activeItemId: 'loose' })
    await useStore.getState().deleteItem('loose')
    expect(useStore.getState().activeItemId).toBeNull()
  })

  it('rolls the phone remote on from the end of an item as Next does here, and nowhere from one outside the playlist', async () => {
    useStore.getState().setActivePlaylist('p')
    await useStore.getState().goLiveSlide('a', 2)
    expect(await remoteRoll('a', 1)).toBe(true)
    expect(up()).toBe('b:0')
    expect(useStore.getState()).toMatchObject({ activeItemId: 'b', activeEntry: 3 })
    expect(await remoteRoll('b', -1)).toBe(true)
    expect(up()).toBe('a:2')
    expect(await remoteRoll('loose', 1)).toBe(false)
    expect(up()).toBe('a:2')
  })

  it('steps on from the slide up, found by its id, where the remote sent its place in the song order', async () => {
    useStore.getState().setActivePlaylist('p')
    // The song order plays a-1 first, so the remote sent it as 0.
    report({ type: 'slide', itemId: 'a', slideIndex: 0, slide: slide('a-1') })
    expect(useStore.getState().liveSlideAt()).toEqual({ itemId: 'a', index: 1 })
    await useStore.getState().nextSlide()
    expect(up()).toBe('a:2')
  })

  it('places a duplicate after the entry it was made from, and in no playlist when it was made in none', async () => {
    const saved: Playlist[] = []
    const bridge = (globalThis as unknown as { window: { autosermon: Record<string, unknown> } }).window.autosermon
    bridge['library:duplicateItem'] = async (id: string) => ({ ...item(id, 1), id: `${id}-copy` })
    bridge['library:savePlaylist'] = async (p: Playlist) => {
      saved.push(p)
      return p
    }
    useStore.getState().setActivePlaylist('r')
    // The operator is on one entry and right-clicks another of the same presentation: the one clicked counts.
    useStore.getState().setActiveItem('blank', 0)
    await useStore.getState().duplicateItem('blank', { playlistId: 'r', entry: 2 })
    expect(saved.at(-1)?.itemIds).toEqual(['blank', 'a', 'blank', 'blank-copy', 'b'])
    const ids = useStore.getState().items.map((i) => i.id)
    expect(ids.filter((id) => id === 'blank-copy')).toHaveLength(1)
    expect(ids.indexOf('blank-copy')).toBe(ids.indexOf('blank') + 1)

    // From a library folder, with the playlist open beside it.
    await useStore.getState().duplicateItem('a')
    expect(saved, 'a copy made in a folder went into the open playlist').toHaveLength(1)
  })
})

describe('the slide of an item that is up', () => {
  const program = (slideIndex: number, id: string) =>
    ({ live: true, blackout: false, content: { type: 'slide', itemId: 'a', slideIndex, slide: slide(id) } }) as never
  const slides = ITEMS[0]!.slides

  it('is found by its id among the item’s slides when they are given', () => {
    expect(liveSlideIndex(program(0, 'a-2'), 'a', slides)).toBe(2)
    expect(programSlideIndex(program(0, 'a-2'), 'a', slides)).toBe(2)
    expect(liveSlideIndex(program(1, 'a-1'), 'a', slides)).toBe(1)
  })

  it('is none when the item no longer has it, and the index sent when no slides are given', () => {
    expect(liveSlideIndex(program(0, 'gone'), 'a', slides)).toBeNull()
    expect(liveSlideIndex(program(0, 'a-2'), 'a')).toBe(0)
    expect(liveSlideIndex(program(0, 'a-2'), 'b', slides)).toBeNull()
  })
})
