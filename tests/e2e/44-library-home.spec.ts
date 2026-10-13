/**
 * The library is the entry point.
 *
 * An item lives in a folder — that is its address. Without one it shows in
 * "All items" and nowhere else, every dialog asking where to put something
 * has to offer a "nowhere" that should not exist, and a church that has been
 * running for a year has a flat pile instead of a library. These pin the
 * rules that make that true: seeded content is filed, anything saved is
 * filed, and deleting a folder re-files what was in it rather than orphaning
 * it.
 */
import { expect, test } from '@playwright/test'
import { invoke, launch, type Harness } from './helpers'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import type { Folder, ServiceItem } from '../../src/shared/types'

let h: Harness

const snapshot = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

test.beforeAll(async () => {
  h = await launch()
})
test.afterAll(async () => {
  await h?.close()
})

test('a fresh library ships folders, and every seeded item is in one', async () => {
  const snap = await snapshot()

  expect(snap.folders.length, 'a new library has no folders to put anything in').toBeGreaterThan(0)
  const names = snap.folders.map((f) => f.name)
  expect(names, 'songs need somewhere obvious to live').toContain('Songs')

  const known = new Set(snap.folders.map((f) => f.id))
  const homeless = snap.items.filter((i) => !i.folderId || !known.has(i.folderId))
  expect(
    homeless.map((i) => i.name),
    'the sample items were dropped into the library with no folder'
  ).toEqual([])

  // Filed by what they are, not all in one bucket.
  const folderOf = (name: string): string | null =>
    snap.folders.find((f) => f.id === snap.items.find((i) => i.name === name)?.folderId)?.name ?? null
  expect(folderOf('Amazing Grace'), 'a song belongs with the songs').toBe('Songs')
})

test('an item saved with no folder is filed rather than left homeless', async () => {
  const before = await snapshot()
  const saved = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: '44-orphan',
    kind: 'song',
    name: '44 Orphan song',
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: null,
    slides: [],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })

  expect(saved.folderId, 'an item saved without a folder stayed homeless').not.toBeNull()
  const folder = (await snapshot()).folders.find((f) => f.id === saved.folderId)
  expect(folder?.name, 'a song should have been filed with the songs').toBe('Songs')
  expect(before.folders.length).toBeGreaterThan(0)

  await invoke(h.page, 'library:deleteItem', '44-orphan')
})

test('an item pointing at a folder that no longer exists is re-filed on the next save', async () => {
  const saved = await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: '44-ghost-folder',
    kind: 'presentation',
    name: '44 Ghost folder',
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: 'a-folder-that-was-deleted',
    slides: [],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })

  const folders = (await snapshot()).folders
  expect(
    folders.some((f) => f.id === saved.folderId),
    'the item kept pointing at a folder that is not there'
  ).toBe(true)

  await invoke(h.page, 'library:deleteItem', '44-ghost-folder')
})

test('deleting a top-level folder takes what was in it to Recovery, and it stays deleted', async () => {
  const folder = await invoke<Folder>(h.page, 'library:saveFolder', {
    id: '44-temp-folder',
    name: '44 Temporary',
    parentId: null
  })
  await invoke<ServiceItem>(h.page, 'library:saveItem', {
    id: '44-inside',
    kind: 'song',
    name: '44 Inside the folder',
    color: '#8b9cf5',
    themeId: null,
    arrangement: null,
    folderId: folder.id,
    slides: [],
    tags: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  })

  await invoke(h.page, 'library:deleteFolder', folder.id)
  const snap = await snapshot()
  // Not re-filed into a folder made again for it: deleting a built-in folder used to put it straight back (12 Oct).
  expect(snap.items.some((i) => i.id === '44-inside'), 'the item was re-filed instead of going with its folder').toBe(false)
  expect(snap.folders.some((f) => f.id === folder.id)).toBe(false)
  expect(snap.deleted.find((d) => d.id === folder.id)).toMatchObject({ kind: 'folder', count: 1 })

  await invoke(h.page, 'library:purgeDeleted', folder.id)
})

test('the library setup survives a restart', async () => {
  const before = await snapshot()
  const profile = h.userData
  await h.app.close()
  h = await launch({ userData: profile })

  const after = await snapshot()
  expect(after.folders.map((f) => f.name).sort()).toEqual(before.folders.map((f) => f.name).sort())
  const known = new Set(after.folders.map((f) => f.id))
  expect(after.items.filter((i) => !i.folderId || !known.has(i.folderId)).map((i) => i.name)).toEqual([])
})
