/**
 * Library CRUD: every collection the operator's work lives in.
 *
 * This is the data a church would lose, so each collection is exercised
 * through its whole life — create, read back, edit, delete — and the deletes
 * are checked for what they take with them. A playlist deleted along with its
 * items would be a data-loss bug nobody notices until the next Sunday.
 */
import { expect, test } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type {
  Folder,
  Playlist,
  Schedule,
  ServiceItem,
  TextTemplate,
  Theme,
  ThemeCategory
} from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'

let h: Harness

test.beforeAll(async () => {
  h = await launch()
})

test.afterAll(async () => {
  await h?.close()
})

const snap = (): Promise<LibrarySnapshot> => invoke<LibrarySnapshot>(h.page, 'library:snapshot')

/** A stable id per test run so leftovers cannot collide. */
const id = (prefix: string): string => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`

const blankSlide = (text: string): unknown => ({
  id: id('slide'),
  kind: 'text',
  background: { type: 'solid', value: '#000000' },
  layers: [
    {
      id: id('layer'),
      kind: 'text',
      name: 'Body',
      rect: { x: 10, y: 30, w: 80, h: 40 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      text,
      highlights: [],
      linkedKey: null,
      style: {
        fontFamily: '',
        fontSize: null,
        fontWeight: 600,
        italic: false,
        underline: false,
        strikethrough: false,
        color: '#ffffff',
        align: 'center',
        verticalAlign: 'middle',
        lineHeight: 1.2,
        letterSpacing: 0,
        textTransform: 'none',
        list: 'none',
        autofit: 'shrink',
        padding: 24,
        boxBackground: null,
        boxOpacity: 1,
        stroke: null,
        shadow: null,
        highlightColor: '#f0a24b'
      }
    }
  ],
  transition: { kind: 'fade', duration: 200 }
})

const makeItem = (name: string): unknown => ({
  id: id('item'),
  kind: 'presentation',
  name,
  color: '#8b9cf5',
  slides: [blankSlide('First'), blankSlide('Second')],
  tags: [],
  createdAt: Date.now(),
  updatedAt: Date.now()
})

test.describe('items', () => {
  test('saves, reads back and edits an item', async () => {
    const item = makeItem('CRUD Item') as ServiceItem
    const saved = await invoke<ServiceItem>(h.page, 'library:saveItem', item)
    expect(saved.id).toBe(item.id)
    expect(saved.slides.length).toBe(2)

    expect((await snap()).items.some((i) => i.id === item.id)).toBe(true)

    const edited = { ...saved, name: 'CRUD Item renamed', color: '#e5484d' }
    await invoke(h.page, 'library:saveItem', edited)

    const after = (await snap()).items.find((i) => i.id === item.id)!
    expect(after.name).toBe('CRUD Item renamed')
    expect(after.color).toBe('#e5484d')
    // An edit must not disturb the slides.
    expect(after.slides.length).toBe(2)
  })

  test('duplicating produces a separate copy, not a second reference', async () => {
    const item = makeItem('Duplicate Source') as ServiceItem
    await invoke(h.page, 'library:saveItem', item)

    const copy = await invoke<ServiceItem>(h.page, 'library:duplicateItem', item.id)
    expect(copy.id).not.toBe(item.id)
    expect(copy.slides.length).toBe(item.slides.length)
    // Slide ids must be fresh, or editing the copy would edit the original.
    const originalSlideIds = new Set(item.slides.map((s) => s.id))
    for (const slide of copy.slides) expect(originalSlideIds.has(slide.id)).toBe(false)

    // Editing the copy leaves the original alone.
    await invoke(h.page, 'library:saveItem', { ...copy, name: 'Only the copy changed' })
    const source = (await snap()).items.find((i) => i.id === item.id)!
    expect(source.name).toBe('Duplicate Source')
  })

  test('delete moves to recovery, restore brings it back, purge removes it', async () => {
    const item = makeItem('Doomed') as ServiceItem
    await invoke(h.page, 'library:saveItem', item)

    await invoke(h.page, 'library:deleteItem', item.id)
    let s = await snap()
    expect(s.items.some((i) => i.id === item.id)).toBe(false)
    expect(s.deleted.some((d) => d.id === item.id), 'must be recoverable').toBe(true)

    await invoke(h.page, 'library:restoreItem', item.id)
    s = await snap()
    expect(s.items.some((i) => i.id === item.id)).toBe(true)
    expect(s.deleted.some((d) => d.id === item.id)).toBe(false)

    await invoke(h.page, 'library:deleteItem', item.id)
    await invoke(h.page, 'library:purgeDeleted', item.id)
    s = await snap()
    expect(s.items.some((i) => i.id === item.id)).toBe(false)
    expect(s.deleted.some((d) => d.id === item.id), 'purge is permanent').toBe(false)
  })

  test('deleting an unknown id is a no-op rather than an error', async () => {
    const before = (await snap()).items.length
    await invoke(h.page, 'library:deleteItem', 'no-such-item')
    expect((await snap()).items.length).toBe(before)
  })
})

test.describe('playlists', () => {
  test('saves a playlist and edits its running order', async () => {
    const items = (await snap()).items.slice(0, 2)
    const playlist: Playlist = {
      id: id('pl'),
      name: 'CRUD Service',
      itemIds: items.map((i) => i.id),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }

    const saved = await invoke<Playlist>(h.page, 'library:savePlaylist', playlist)
    expect(saved.itemIds.length).toBe(items.length)

    const reordered = { ...saved, itemIds: [...saved.itemIds].reverse() }
    await invoke(h.page, 'library:savePlaylist', reordered)
    const after = (await snap()).playlists.find((p) => p.id === playlist.id)!
    expect(after.itemIds).toEqual(reordered.itemIds)
  })

  test('deleting a playlist keeps the items it referenced', async () => {
    const items = (await snap()).items.slice(0, 2)
    const playlist: Playlist = {
      id: id('pl'),
      name: 'Disposable Service',
      itemIds: items.map((i) => i.id),
      createdAt: Date.now(),
      updatedAt: Date.now()
    }
    await invoke(h.page, 'library:savePlaylist', playlist)
    await invoke(h.page, 'library:deletePlaylist', playlist.id)

    const s = await snap()
    expect(s.playlists.some((p) => p.id === playlist.id)).toBe(false)
    // A playlist is an ordering, not a container: its items outlive it.
    for (const item of items) expect(s.items.some((i) => i.id === item.id)).toBe(true)
  })
})

test.describe('folders', () => {
  test('saves, nests and deletes a folder', async () => {
    const parent: Folder = { id: id('folder'), name: 'Songs', parentId: null }
    const child: Folder = { id: id('folder'), name: 'Christmas', parentId: parent.id }

    await invoke(h.page, 'library:saveFolder', parent)
    await invoke(h.page, 'library:saveFolder', child)

    let s = await snap()
    expect(s.folders.find((f) => f.id === child.id)?.parentId).toBe(parent.id)

    await invoke(h.page, 'library:deleteFolder', child.id)
    await invoke(h.page, 'library:deleteFolder', parent.id)
    s = await snap()
    expect(s.folders.some((f) => f.id === parent.id)).toBe(false)
  })

  test('deleting a folder puts it in recovery with its items, and restore brings it back whole', async () => {
    const folder: Folder = { id: id('folder'), name: 'Temporary', parentId: null }
    const inner: Folder = { id: id('folder'), name: 'Inner', parentId: folder.id }
    await invoke(h.page, 'library:saveFolder', folder)
    await invoke(h.page, 'library:saveFolder', inner)

    const item = { ...(makeItem('Filed Away') as ServiceItem), folderId: folder.id }
    const deeper = { ...(makeItem('Filed Deeper') as ServiceItem), folderId: inner.id }
    await invoke(h.page, 'library:saveItem', item)
    await invoke(h.page, 'library:saveItem', deeper)

    await invoke(h.page, 'library:deleteFolder', folder.id)
    let s = await snap()
    expect(s.folders.some((f) => f.id === folder.id || f.id === inner.id)).toBe(false)
    expect(s.items.some((i) => i.id === item.id || i.id === deeper.id)).toBe(false)
    expect(s.deleted.find((d) => d.id === folder.id)).toMatchObject({ kind: 'folder', name: 'Temporary', count: 2 })

    await invoke(h.page, 'library:restoreItem', folder.id)
    s = await snap()
    expect(s.folders.find((f) => f.id === inner.id)?.parentId).toBe(folder.id)
    expect(s.items.find((i) => i.id === item.id)?.folderId).toBe(folder.id)
    expect(s.items.find((i) => i.id === deeper.id)?.folderId).toBe(inner.id)
    expect(s.deleted.some((d) => d.id === folder.id)).toBe(false)
  })
})

test.describe('themes', () => {
  test('saves and edits a theme', async () => {
    const base = (await snap()).themes[0]
    const theme: Theme = {
      ...base,
      id: id('theme'),
      name: 'CRUD Theme',
      system: false,
      createdAt: Date.now(),
      updatedAt: Date.now()
    }

    const saved = await invoke<Theme>(h.page, 'library:saveTheme', theme)
    expect(saved.name).toBe('CRUD Theme')

    await invoke(h.page, 'library:saveTheme', { ...saved, name: 'CRUD Theme v2' })
    expect((await snap()).themes.find((t) => t.id === theme.id)?.name).toBe('CRUD Theme v2')

    await invoke(h.page, 'library:deleteTheme', theme.id)
    expect((await snap()).themes.some((t) => t.id === theme.id)).toBe(false)
  })

  test('a built-in theme can be deleted, so a church sets up only the themes it uses', async () => {
    const system = (await snap()).themes.find((t) => t.system)
    expect(system, 'built-in themes should ship').toBeTruthy()

    await invoke(h.page, 'library:deleteTheme', system!.id)
    expect((await snap()).themes.some((t) => t.id === system!.id)).toBe(false)
    // Saved again under its id, it is back (an undo does this).
    await invoke(h.page, 'library:saveTheme', system)
    expect((await snap()).themes.some((t) => t.id === system!.id)).toBe(true)
  })
})

test.describe('templates', () => {
  test('saves, edits and deletes a text template', async () => {
    const base = (await snap()).templates[0]
    const template: TextTemplate = { ...base, id: id('tpl'), name: 'CRUD Template' }

    await invoke(h.page, 'library:saveTemplate', template)
    expect((await snap()).templates.some((t) => t.id === template.id)).toBe(true)

    await invoke(h.page, 'library:saveTemplate', { ...template, aiPrompt: 'Split by point.' })
    expect((await snap()).templates.find((t) => t.id === template.id)?.aiPrompt).toBe('Split by point.')

    await invoke(h.page, 'library:deleteTemplate', template.id)
    expect((await snap()).templates.some((t) => t.id === template.id)).toBe(false)
  })
})

test.describe('schedules', () => {
  test('saves, edits and deletes a schedule', async () => {
    const schedule: Schedule = {
      id: id('sched'),
      name: 'CRUD Service Order',
      sessions: [
        { id: id('sess'), name: 'Welcome', start: '10:00', duration: 300, triggered: false },
        { id: id('sess'), name: 'Worship', start: '10:05', duration: 900, triggered: false }
      ],
      createdAt: Date.now(),
      updatedAt: Date.now()
    }

    const saved = await invoke<Schedule>(h.page, 'library:saveSchedule', schedule)
    expect(saved.sessions.length).toBe(2)

    await invoke(h.page, 'library:saveSchedule', {
      ...saved,
      sessions: [...saved.sessions, { id: id('sess'), name: 'Sermon', start: '10:20', duration: 1800, triggered: false }]
    })
    expect((await snap()).schedules.find((s) => s.id === schedule.id)?.sessions.length).toBe(3)

    await invoke(h.page, 'library:deleteSchedule', schedule.id)
    expect((await snap()).schedules.some((s) => s.id === schedule.id)).toBe(false)
  })
})

test.describe('theme categories', () => {
  test('saves, renames and deletes a category, and its themes are kept', async () => {
    const before = (await snap()).themeCategories
    // The two a library always has, and the ones verses and notes ship in.
    expect(before.map((c) => c.id)).toEqual(expect.arrayContaining(['category-system', 'category-mine', 'category-scripture', 'category-notes']))

    const category: ThemeCategory = { id: id('category'), name: 'CRUD Christmas', createdAt: Date.now(), updatedAt: Date.now() }
    const saved = await invoke<ThemeCategory>(h.page, 'library:saveThemeCategory', category)
    expect(saved).toMatchObject({ id: category.id, name: 'CRUD Christmas' })
    expect(saved.system, 'a category of the church’s own is not fixed').toBeFalsy()
    expect((await snap()).themeCategories.some((c) => c.id === category.id)).toBe(true)

    // Renamed: saved again under the same id.
    await invoke(h.page, 'library:saveThemeCategory', { ...saved, name: 'CRUD Christmas v2' })
    expect((await snap()).themeCategories.find((c) => c.id === category.id)?.name).toBe('CRUD Christmas v2')

    // A theme filed in it.
    const base = (await snap()).themes[0]!
    const theme: Theme = { ...base, id: id('theme'), name: 'CRUD Filed', system: false, categoryId: category.id }
    await invoke(h.page, 'library:saveTheme', theme)
    expect((await snap()).themes.find((t) => t.id === theme.id)?.categoryId).toBe(category.id)

    // Deleting the category keeps the theme, back in My themes.
    await invoke(h.page, 'library:deleteThemeCategory', category.id)
    const after = await snap()
    expect(after.themeCategories.some((c) => c.id === category.id)).toBe(false)
    const kept = after.themes.find((t) => t.id === theme.id)
    expect(kept, 'the theme filed in a deleted category').toBeTruthy()
    expect(kept!.categoryId ?? null).toBeNull()

    await invoke(h.page, 'library:deleteTheme', theme.id)
  })

  test('a second category of a name already taken is numbered, and one with no name is refused', async () => {
    const first = await invoke<ThemeCategory>(h.page, 'library:saveThemeCategory', {
      id: id('category'),
      name: 'CRUD Easter',
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    const second = await invoke<ThemeCategory>(h.page, 'library:saveThemeCategory', {
      id: id('category'),
      name: 'crud easter',
      createdAt: Date.now(),
      updatedAt: Date.now()
    })
    expect(first.name).toBe('CRUD Easter')
    expect(second.name, 'two of one name could not be told apart in a menu').not.toBe(first.name)
    expect(second.name.toLowerCase()).not.toBe(first.name.toLowerCase())
    expect(second.name.toLowerCase().startsWith('crud easter')).toBe(true)

    const count = (await snap()).themeCategories.length
    await expect(
      invoke(h.page, 'library:saveThemeCategory', { id: id('category'), name: '   ', createdAt: Date.now(), updatedAt: Date.now() })
    ).rejects.toThrow(/A category needs a name/)
    expect((await snap()).themeCategories.length).toBe(count)

    await invoke(h.page, 'library:deleteThemeCategory', first.id)
    await invoke(h.page, 'library:deleteThemeCategory', second.id)
  })

  test('System and My themes cannot be deleted, only renamed', async () => {
    for (const fixed of ['category-system', 'category-mine']) {
      await expect(invoke(h.page, 'library:deleteThemeCategory', fixed)).rejects.toThrow(/System and My themes cannot be deleted/)
      expect((await snap()).themeCategories.some((c) => c.id === fixed)).toBe(true)
    }
    const mine = (await snap()).themeCategories.find((c) => c.id === 'category-mine')!
    await invoke(h.page, 'library:saveThemeCategory', { ...mine, name: 'Ours' })
    const renamed = (await snap()).themeCategories.find((c) => c.id === 'category-mine')!
    expect(renamed).toMatchObject({ name: 'Ours', system: true })
    await invoke(h.page, 'library:saveThemeCategory', { ...renamed, name: mine.name })
  })
})

test.describe('persistence', () => {
  test('everything written survives a reload from disk', async () => {
    const item = makeItem('Survives Reload') as ServiceItem
    await invoke(h.page, 'library:saveItem', item)

    // The store debounces writes, so give it a beat before re-reading.
    await h.page.waitForTimeout(600)
    await h.page.reload()
    await h.page.waitForSelector('header', { timeout: 30_000 })

    const after = await snap()
    expect(after.items.some((i) => i.id === item.id)).toBe(true)
  })
})

test.describe('backup and restore', () => {
  test('a backup can be restored, bringing back what was deleted since', async () => {
    // The disaster-recovery path. If this does not work, nothing else about
    // the library mattering matters.
    const marker = makeItem('Present At Backup') as ServiceItem
    await invoke(h.page, 'library:saveItem', marker)
    await h.page.waitForTimeout(400)

    const backup = await invoke<{ canceled: boolean; path?: string | null }>(h.page, 'doc:backup')
    expect(backup.canceled).toBe(false)
    expect(backup.path).toBeTruthy()

    // Lose it the way a real accident would: deleted and purged.
    await invoke(h.page, 'library:deleteItem', marker.id)
    await invoke(h.page, 'library:purgeDeleted', marker.id)
    expect((await snap()).items.some((i) => i.id === marker.id)).toBe(false)

    const restored = await invoke<{ ok: boolean; error?: string }>(h.page, 'doc:restore', backup.path)
    expect(restored.error ?? '').toBe('')
    expect(restored.ok).toBe(true)

    await expect
      .poll(async () => (await snap()).items.some((i) => i.id === marker.id), { timeout: 8000 })
      .toBe(true)
  })

  test('media shelves survive a backup round trip', async () => {
    /*
     * The backup carried assets but not the shelves they were filed on, so a
     * restore silently unfiled everything a church had organised — and with
     * no folder record left, nothing could put it back.
     */
    const folder = await invoke<Folder>(h.page, 'media:saveFolder', {
      id: '17-shelf',
      name: '17 Backdrops',
      parentId: null
    })
    await h.page.waitForTimeout(300)

    const backup = await invoke<{ canceled: boolean; path?: string | null }>(h.page, 'doc:backup')
    expect(backup.path).toBeTruthy()

    await invoke(h.page, 'media:deleteFolder', folder.id)
    await expect
      .poll(async () => (await snap()).mediaFolders?.some((f) => f.id === folder.id) ?? false)
      .toBe(false)

    const restored = await invoke<{ ok: boolean; error?: string }>(h.page, 'doc:restore', backup.path)
    expect(restored.error ?? '').toBe('')

    await expect
      .poll(async () => (await snap()).mediaFolders?.some((f) => f.id === folder.id) ?? false, {
        timeout: 8000
      })
      .toBe(true)

    await invoke(h.page, 'media:deleteFolder', folder.id)
  })

  test('restoring from a file that is not a backup is refused', async () => {
    const res = await invoke<{ ok: boolean; error?: string }>(
      h.page,
      'doc:restore',
      join(tmpdir(), 'definitely-not-a-backup.asbak')
    )
    expect(res.ok).toBe(false)
    expect(res.error, 'a refused restore must say why').toBeTruthy()
  })

  test('restore with no path and no picker is a clean cancel', async () => {
    const res = await invoke<{ ok: boolean; error?: string }>(h.page, 'doc:restore')
    expect(res.ok).toBe(false)
    expect(res.error).toBe('Cancelled')
  })
})
