/**
 * What "undo that" puts back, and what it leaves alone.
 *
 * Run against the real services in a temp profile, the way the assistant's
 * other action tests are. Three things the assistant's undo used to get wrong:
 * a picture or video it brought in stayed (while undo said "Undid"), a screen
 * it removed came back under a new id (so every look and slide action naming
 * it lost it), and a record the operator changed after the assistant did was
 * written over with the old one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActionEnv, ActionOutcome, ConversationScope } from '../../src/main/services/ai/actions/types'
import type { Folder, MediaAsset, Output, Playlist, ServiceItem, Look, Theme, ThemeCategory } from '../../src/shared/types'

const pick = vi.hoisted(() => ({ paths: [] as string[] }))

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  class BrowserWindow {
    static getAllWindows(): unknown[] {
      return []
    }
    constructor() {
      throw new Error('no windows in a unit test')
    }
  }
  return {
    app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false, getName: () => 'AutoSermon' },
    // The file picker answers with whatever a test has set out.
    dialog: { showOpenDialog: async () => ({ canceled: pick.paths.length === 0, filePaths: pick.paths }), showSaveDialog: async () => ({ canceled: true }) },
    shell: {
      showItemInFolder: () => undefined,
      openExternal: async () => undefined,
      openPath: async () => '',
      // The Recycle Bin: what goes in it is gone from the folder.
      trashItem: async (path: string) => (await import('node:fs')).rmSync(path, { recursive: true })
    },
    nativeImage: {
      createFromBuffer: () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 1, height: 1 }),
        resize: () => ({ toJPEG: () => Buffer.from('thumb') }),
        toJPEG: () => Buffer.from('thumb')
      })
    },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { startApp, pngBytes } = await import('./assistant-harness')
const { actionNamed } = await import('../../src/main/services/ai/actions/catalog')
const { checkArgs } = await import('../../src/main/services/ai/actions/schema')
const { UndoLog, restoreGroup } = await import('../../src/main/services/ai/actions/undo')

type App = Awaited<ReturnType<typeof startApp>>

let dir = ''
let app: App
let undo = new UndoLog()
const scope: ConversationScope = { attachments: [], stock: new Map(), files: new Set() }

const env = (): ActionEnv => ({ ctx: app.ctx, undo, scope, deps: { proofread: async (text) => ({ text, changes: [] }) } })

/** One action as the assistant runs it: begun, run, sealed with what the records read now, ended. */
const act = async (name: string, args: Record<string, unknown> = {}, key?: string): Promise<ActionOutcome> => {
  const spec = actionNamed(name)
  if (!spec?.run) throw new Error(`${name} is not a main-process action`)
  const checked = checkArgs(spec.args, args)
  if (!checked.ok) throw new Error(checked.error)
  const tracked = name !== 'undo_last'
  if (tracked) undo.begin(name, key)
  try {
    const out = await spec.run(checked.value, env())
    if (tracked) {
      await undo.seal(app.ctx)
      undo.end(out.summary)
    }
    return out
  } catch (err) {
    if (tracked) {
      await undo.seal(app.ctx)
      undo.end(`${name} (partly)`)
    }
    throw err
  }
}

const parts = async (key: string): Promise<unknown[]> => ((await app.call<Record<string, unknown>>('library:parts', [key], null))[key] as unknown[]) ?? []
const itemNamed = async (name: string): Promise<ServiceItem> => {
  const found = ((await parts('items')) as ServiceItem[]).find((i) => i.name === name)
  if (!found) throw new Error(`no item ${name}`)
  return found
}
const mediaList = (): Promise<MediaAsset[]> => app.call<MediaAsset[]>('media:list')
const outputs = (): Promise<Output[]> => app.call<Output[]>('program:outputs')
const textOf = (item: ServiceItem, slide = 0): string => (item.slides[slide].layers.find((l) => l.kind === 'text') as { text: string }).text

/** A picture file of its own, handed to the file picker. */
const picture = (name: string): string => {
  const file = join(dir, `${name}.png`)
  writeFileSync(file, pngBytes(name, 64, 48))
  return file
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-undo-'))
  app = await startApp(dir)
})

afterAll(async () => {
  pick.paths = []
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('media the assistant brought in', () => {
  it('is taken out of the library by undo, and undo says it undid it', async () => {
    const file = picture('fresh')
    pick.paths = [file]
    const before = (await mediaList()).length
    const made = await act('import_media')
    const assetId = (made.data?.assets as Array<{ assetId: string }>)[0].assetId
    expect((await mediaList()).some((m) => m.id === assetId)).toBe(true)

    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    expect((await mediaList()).length).toBe(before)
    expect((await mediaList()).some((m) => m.id === assetId)).toBe(false)
    pick.paths = []
  })

  it('stays when a slide has come to use it, and undo says it kept it', async () => {
    pick.paths = [picture('used')]
    const made = await act('import_media')
    const assetId = (made.data?.assets as Array<{ assetId: string }>)[0].assetId
    // The operator puts it behind a slide, by hand.
    const item = await itemNamed('Sample Sermon')
    item.slides[0].background = { type: 'image', value: '', assetId }
    await app.call('library:saveItem', item)

    const out = await act('undo_last')
    expect(out.summary).toBe('Nothing undone: kept “used.png”, which is in use')
    expect((await mediaList()).some((m) => m.id === assetId)).toBe(true)

    // Put the sermon back as it was for the tests that follow.
    item.slides[0].background = { type: 'none', value: '' }
    await app.call('library:saveItem', item)
    await app.call('media:delete', assetId, 'file')
    pick.paths = []
  })

  it('is not taken when the file was already in the library: only its shelf goes back', async () => {
    const file = picture('already')
    const [existing] = await app.call<MediaAsset[]>('media:import', [file])
    const shelf = await app.call<{ id: string }>('media:saveFolder', { id: 'shelf-undo', name: 'Backgrounds', parentId: null })
    pick.paths = [file]
    await act('import_media', { shelfId: shelf.id })
    expect((await mediaList()).find((m) => m.id === existing.id)?.folderId).toBe(shelf.id)

    await act('undo_last')
    const now = (await mediaList()).find((m) => m.id === existing.id)
    expect(now, 'the picture was there before the assistant, and stays').toBeTruthy()
    expect(now?.folderId ?? null).toBe(existing.folderId ?? null)
    pick.paths = []
  })
})

describe('a screen the assistant removed', () => {
  it('comes back under its own id, and the looks that held it hold it again', async () => {
    const made = await act('add_output', { name: 'Foyer TV' })
    const id = made.data?.outputId as string
    // A saved look that includes it, as the operator would make one.
    const look = await app.call<Look>('program:newLook', 'With foyer')
    expect(Object.keys(look.screens)).toContain(id)

    await act('remove_output', { outputId: id })
    expect((await outputs()).some((o) => o.id === id)).toBe(false)
    const without = (await app.call<{ looks: Look[] }>('program:looks')).looks.find((l) => l.id === look.id)
    expect(Object.keys(without?.screens ?? {})).not.toContain(id)

    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    const back = (await outputs()).find((o) => o.id === id)
    expect(back, 'under the id it had').toMatchObject({ name: 'Foyer TV', windowed: true })
    const held = (await app.call<{ looks: Look[] }>('program:looks')).looks.find((l) => l.id === look.id)
    expect(Object.keys(held?.screens ?? {})).toContain(id)
  })
})

describe('what the operator changed since', () => {
  it('is left as the operator has it, and undo says which', async () => {
    const was = textOf(await itemNamed('Sample Sermon'))
    await act('update_slide', { itemId: (await itemNamed('Sample Sermon')).id, slide: 0, text: 'Assistant words' })
    // By hand, afterwards.
    const edited = await itemNamed('Sample Sermon')
    ;(edited.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = 'Typed by the operator'
    await app.call('library:saveItem', edited)

    const out = await act('undo_last')
    expect(out.summary).toBe('Nothing undone: kept your changes to “Sample Sermon”')
    expect(textOf(await itemNamed('Sample Sermon'))).toBe('Typed by the operator')

    // Put it back for the tests that follow.
    const reset = await itemNamed('Sample Sermon')
    ;(reset.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = was
    await app.call('library:saveItem', reset)
  })

  it('does not hold back a record nobody touched', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const was = textOf(sermon)
    await act('update_slide', { itemId: sermon.id, slide: 0, text: 'Assistant words' })
    expect(textOf(await itemNamed('Sample Sermon'))).toBe('Assistant words')
    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    expect(out.summary).not.toMatch(/kept /)
    expect(textOf(await itemNamed('Sample Sermon'))).toBe(was)
  })

  it('counts the whole request: two actions on one record, then undo, puts back the first state', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const was = textOf(sermon)
    await act('update_slide', { itemId: sermon.id, slide: 0, text: 'First try' }, 'request-1')
    await act('update_slide', { itemId: sermon.id, slide: 0, text: 'Second try' }, 'request-1')
    expect(undo.list().filter((g) => g.key === 'request-1')).toHaveLength(1)
    const out = await act('undo_last')
    expect(out.summary).not.toMatch(/kept /)
    expect(textOf(await itemNamed('Sample Sermon'))).toBe(was)
  })

  it('leaves one record and puts back the others of the same request', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const made = await act('create_prop', { name: 'Undo prop', layers: [{ kind: 'text', text: 'Hi', position: 'bottom', size: 'small' }] }, 'request-2')
    await act('update_slide', { itemId: sermon.id, slide: 0, text: 'Assistant words' }, 'request-2')
    const edited = await itemNamed('Sample Sermon')
    ;(edited.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = 'Mine'
    await app.call('library:saveItem', edited)

    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: .*, but kept your changes to “Sample Sermon”$/)
    expect(textOf(await itemNamed('Sample Sermon'))).toBe('Mine')
    const props = (await parts('props')) as Array<{ id: string }>
    expect(props.some((p) => p.id === made.data?.propId), 'the prop it made is gone').toBe(false)

    const reset = await itemNamed('Sample Sermon')
    ;(reset.slides[0].layers.find((l) => l.kind === 'text') as { text: string }).text = 'Back'
    await app.call('library:saveItem', reset)
  })
})

/*
 * Deleting a folder sends what it holds to Recovery, and a library folder's
 * items out of every playlist: an undo that deleted the folder whatever was
 * in it took the songs the operator had filed in it since out of Sunday's
 * order of service.
 */
describe('a folder the assistant made', () => {
  const folders = async (): Promise<Folder[]> => (await parts('folders')) as Folder[]
  const playlists = async (): Promise<Playlist[]> => (await parts('playlists')) as Playlist[]
  const deleted = async (): Promise<Array<{ id: string }>> => (await app.call<{ deleted?: Array<{ id: string }> }>('library:parts', ['trash'], null)).deleted ?? []

  it('goes while it is empty', async () => {
    const made = await act('create_folder', { name: 'Undo empty' })
    const id = made.data?.folderId as string
    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    expect((await folders()).some((f) => f.id === id)).toBe(false)
  })

  it('stays with the songs the operator filed in it since, and they stay in their playlists', async () => {
    const made = await act('create_folder', { name: 'Easter' })
    const id = made.data?.folderId as string
    const grace = await itemNamed('Amazing Grace')
    const was = grace.folderId
    // By hand, afterwards.
    await app.call('library:saveItem', { ...grace, folderId: id })
    const holding = (await playlists()).filter((p) => p.itemIds.includes(grace.id)).map((p) => p.id)
    expect(holding.length).toBeGreaterThan(0)

    const out = await act('undo_last')
    expect(out.summary).toBe('Nothing undone: kept “Easter”, which is in use')
    expect((await folders()).some((f) => f.id === id)).toBe(true)
    expect((await itemNamed('Amazing Grace')).folderId).toBe(id)
    expect((await playlists()).filter((p) => p.itemIds.includes(grace.id)).map((p) => p.id)).toEqual(holding)
    expect((await deleted()).some((d) => d.id === id)).toBe(false)

    // Put it back for the tests that follow.
    await app.call('library:saveItem', { ...(await itemNamed('Amazing Grace')), folderId: was })
    await app.call('library:deleteFolder', id)
  })

  it('goes with the item the same request made in it', async () => {
    const made = await act('create_folder', { name: 'Undo with a song' }, 'request-folder')
    const id = made.data?.folderId as string
    const song = await act('create_item', { name: 'Undo song', folderId: id, text: 'La la' }, 'request-folder')
    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    expect(out.summary).not.toMatch(/kept /)
    expect((await folders()).some((f) => f.id === id)).toBe(false)
    expect(((await parts('items')) as ServiceItem[]).some((i) => i.id === song.data?.itemId)).toBe(false)
  })

  it('a playlist folder stays with the playlists the operator filed in it, and they stay out of Recovery', async () => {
    const made = await act('create_playlist_folder', { name: 'Undo 2026' })
    const id = made.data?.playlistFolderId as string
    const sample = (await playlists()).find((p) => p.name === 'Sample Service') as Playlist
    await app.call('library:savePlaylist', { ...sample, folderId: id })

    const out = await act('undo_last')
    expect(out.summary).toBe('Nothing undone: kept “Undo 2026”, which is in use')
    expect((await playlists()).find((p) => p.id === sample.id)?.folderId).toBe(id)
    expect((await deleted()).some((d) => d.id === sample.id)).toBe(false)

    const { folderId: _in, ...atTop } = (await playlists()).find((p) => p.id === sample.id) as Playlist
    await app.call('library:savePlaylist', atTop)
    await app.call('library:deletePlaylistFolder', id)
  })

  it('an empty playlist folder goes', async () => {
    const made = await act('create_playlist_folder', { name: 'Undo empty list folder' })
    const id = made.data?.playlistFolderId as string
    await act('undo_last')
    expect(((await parts('playlistFolders')) as Array<{ id: string }>).some((f) => f.id === id)).toBe(false)
  })
})

describe('theme categories, and the boxes a screen’s verses go in', () => {
  it('a deleted category comes back with its themes filed in it again', async () => {
    const made = await act('create_theme_category', { name: 'Undo Easter' })
    const categoryId = made.data?.categoryId as string
    const theme = await act('create_theme', { name: 'Undo Easter morning', categoryId })
    const themeId = theme.data?.themeId as string
    await act('delete_theme_category', { categoryId })
    expect(((await parts('themes')) as Theme[]).find((t) => t.id === themeId)?.categoryId).toBeUndefined()

    const out = await act('undo_last')
    expect(out.summary).toMatch(/^Undid: /)
    expect(((await parts('themeCategories')) as ThemeCategory[]).find((c) => c.id === categoryId)).toMatchObject({ name: 'Undo Easter' })
    expect(((await parts('themes')) as Theme[]).find((t) => t.id === themeId)?.categoryId).toBe(categoryId)
  })

  it('a screen’s verse theme and the boxes chosen with it go back, the boxes to none', async () => {
    if (!(await outputs()).some((o) => o.name === 'Livestream')) await app.call('program:setupScreens')
    const before = (await outputs()).find((o) => o.name === 'Livestream') as Output
    await act('set_scripture_theme', { outputId: before.id, themeId: 'layout-scripture-upper-half', referenceBox: null })
    expect((await outputs()).find((o) => o.id === before.id)).toMatchObject({ scriptureLayoutId: 'layout-scripture-upper-half', scriptureBoxes: { reference: null } })

    await act('undo_last')
    const after = (await outputs()).find((o) => o.id === before.id)
    expect(after?.scriptureLayoutId).toBe(before.scriptureLayoutId)
    expect(after?.scriptureBoxes ?? null).toEqual(before.scriptureBoxes ?? null)
  })
})

describe('a record that cannot be put back', () => {
  it('is reported and does not stop the others', async () => {
    const made = await act('create_prop', { name: 'Held back by nothing', layers: [{ kind: 'text', text: 'Hi', position: 'bottom', size: 'small' }] })
    const propId = made.data?.propId as string
    const group = {
      id: 'undo-test',
      at: Date.now(),
      label: 'Two changes',
      actions: 1,
      changes: [
        { kind: 'prop' as const, id: propId, before: null },
        // Newest first: this one is tried first, and its file is not in the library.
        { kind: 'media' as const, id: 'gone-for-good', before: { name: 'Was', fit: 'cover' }, name: '“Old picture”' }
      ]
    }
    const report = await restoreGroup(app.ctx, group)
    expect(report.failed).toEqual(['“Old picture”'])
    expect(report.restored).toHaveLength(1)
    expect(((await parts('props')) as Array<{ id: string }>).some((p) => p.id === propId)).toBe(false)
    undo = new UndoLog()
  })
})
