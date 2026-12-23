/**
 * The folder Add content offers for what is new (22 Dec 2026).
 *
 * What is in a folder of songs is followed as a song. The folder offered was
 * the open presentation's, so after importing a song a sermon's PowerPoint was
 * offered the Songs folder, and Auto would have followed it as one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folder, Settings } from '../../src/shared/types'

const st = vi.hoisted(() => ({
  folders: [] as Array<{ id: string; name: string; parentId: string | null }>,
  items: [] as Array<{ id: string; folderId: string | null }>,
  playlists: [] as Array<{ id: string }>,
  activeItemId: null as string | null,
  activePlaylistId: null as string | null,
  settings: { ui: { addTo: null } } as unknown,
  patchSettings: (() => Promise.resolve()) as (patch: { ui: { addTo: unknown } }) => Promise<void>
}))
vi.mock('@/store', () => ({ useStore: { getState: () => st } }))

const { folderFor, rememberAddTo, rememberedFolder } = await import('../../src/renderer/src/lib/addTo')

type AddTo = NonNullable<Settings['ui']['addTo']>
const kept = (): AddTo | null => (st.settings as { ui: { addTo: AddTo | null } }).ui.addTo
const folder = (id: string, name: string, parentId: string | null = null): Pick<Folder, 'id' | 'name' | 'parentId'> => ({ id, name, parentId })

beforeEach(() => {
  st.folders = [folder('songs', 'Songs'), folder('hymns', 'Old ones', 'songs'), folder('sermons', 'Sermons'), folder('notices', 'Announcements')] as never
  st.items = [
    { id: 'song', folderId: 'songs' },
    { id: 'hymn', folderId: 'hymns' },
    { id: 'notice', folderId: 'notices' }
  ]
  st.activeItemId = null
  st.settings = { ui: { addTo: null } }
  st.patchSettings = (patch) => {
    st.settings = { ui: patch.ui }
    return Promise.resolve()
  }
})

describe('the folder offered', () => {
  it('is the songs’ for a song, and never for anything else', () => {
    expect(folderFor(true)).toBe('songs')
    for (const open of [null, 'song', 'hymn']) {
      st.activeItemId = open
      expect(folderFor(false), `with ${open ?? 'nothing'} open`).toBe('sermons')
    }
  })

  it('is the open presentation’s, when that is no folder of songs', () => {
    st.activeItemId = 'notice'
    expect(folderFor(false)).toBe('notices')
  })

  it('is the one chosen last, for songs and for the rest', () => {
    rememberAddTo(false, 'notices', null)
    rememberAddTo(true, 'hymns', null)
    st.activeItemId = 'song'
    expect(folderFor(false)).toBe('notices')
    expect(folderFor(true)).toBe('hymns')
  })

  it('takes a folder of songs chosen by hand as the songs’ own', () => {
    rememberAddTo(false, 'hymns', null)
    expect(kept()).toMatchObject({ songFolderId: 'hymns', folderId: null })
    expect(folderFor(true)).toBe('hymns')
    expect(folderFor(false), 'the next sermon was offered the songs').toBe('sermons')
  })

  it('does not bring back a folder of songs that was kept for the rest before this', () => {
    st.settings = { ui: { addTo: { folderId: 'songs', songFolderId: null, playlistId: null, openPlaylistId: null } } }
    expect(rememberedFolder(false)).toBeNull()
    expect(folderFor(false)).toBe('sermons')
  })

  it('is a folder of songs when there is no other', () => {
    st.folders = [folder('hymns', 'Hymns')] as never
    expect(folderFor(true)).toBe('hymns')
    expect(folderFor(false)).toBe('hymns')
  })
})
