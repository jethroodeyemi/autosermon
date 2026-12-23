/**
 * What the assistant's library and input actions take a name to mean.
 *
 *  - A playlist folder named by a name two folders have (2025 › January and
 *    2026 › January) took the first one, and delete_playlist_folder sent its
 *    playlists to Recovery. A name is as good as an id only when one folder
 *    has it.
 *  - move_playlist given both a folder and a playlist to go before put it
 *    before that playlist, wherever it was, and said it had gone into the
 *    folder. It took ids only, though a unique name is promised everywhere.
 *  - add_input stored the device names read scope "devices" lists as they
 *    are, and two kinds of them never open: the system default listed again
 *    as "Default - …" or "Communications - …", and "Microphone 1" while the
 *    names are hidden.
 *  - read showed a video input layer without the camera it shows.
 *
 * Run against the real services in a temp profile.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActionEnv, ActionOutcome, ConversationScope } from '../../src/main/services/ai/actions/types'
import type { Playlist, PlaylistFolder, VideoInputLayer } from '../../src/shared/types'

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
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: { showItemInFolder: () => undefined, openExternal: async () => undefined, openPath: async () => '' },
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

const { startApp } = await import('./assistant-harness')
const { actionNamed } = await import('../../src/main/services/ai/actions/catalog')
const { checkArgs } = await import('../../src/main/services/ai/actions/schema')
const { UndoLog } = await import('../../src/main/services/ai/actions/undo')
const R = await import('../../src/main/services/ai/actions/resolve')
const { layerSummary } = await import('../../src/main/services/ai/actions/build')
const { readScope } = await import('../../src/main/services/ai/actions/reads')

type App = Awaited<ReturnType<typeof startApp>>

let dir = ''
let app: App
const scope: ConversationScope = { attachments: [], stock: new Map(), files: new Set() }
const env = (): ActionEnv => ({ ctx: app.ctx, undo: new UndoLog(), scope, deps: { proofread: async (text) => ({ text, changes: [] }) } })

const act = async (name: string, args: Record<string, unknown>): Promise<ActionOutcome> => {
  const spec = actionNamed(name)
  if (!spec?.run) throw new Error(`${name} is not a main-process action`)
  const checked = checkArgs(spec.args, args)
  if (!checked.ok) throw new Error(checked.error)
  return spec.run(checked.value, env())
}

const parts = async <T,>(key: string): Promise<T[]> => ((await app.call<Record<string, unknown>>('library:parts', [key], null))[key] as T[]) ?? []
const playlistNamed = async (name: string): Promise<Playlist> => (await parts<Playlist>('playlists')).find((p) => p.name === name) as Playlist
const now = Date.now()
const playlist = (id: string, name: string, folderId?: string): Playlist => ({ id, name, itemIds: [], ...(folderId ? { folderId } : {}), createdAt: now, updatedAt: now })
const folder = (id: string, name: string, parentId: string | null = null): PlaylistFolder => ({ id, name, parentId })

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-names-'))
  app = await startApp(dir)
  for (const f of [folder('y2025', '2025'), folder('y2026', '2026'), folder('jan25', 'January', 'y2025'), folder('jan26', 'January', 'y2026'), folder('youth', 'Youth')]) {
    await app.call('library:savePlaylistFolder', f)
  }
  await app.call('library:savePlaylist', playlist('easter', 'Easter'))
  await app.call('library:savePlaylist', playlist('sunday', 'Sunday 12 Oct'))
  await app.call('library:savePlaylist', playlist('camp', 'Youth camp', 'youth'))
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('a playlist folder by name', () => {
  it('is refused when two folders have the name, and nothing is deleted', async () => {
    await expect(R.playlistFolder(env(), 'January')).rejects.toThrow(/More than one playlist folder is called "January": January \(jan25\), January \(jan26\)/)
    await expect(act('delete_playlist_folder', { folderId: 'January' })).rejects.toThrow(/More than one playlist folder/)
    expect((await parts<PlaylistFolder>('playlistFolders')).filter((f) => f.name === 'January')).toHaveLength(2)
  })

  it('is found when only one folder has it, and by id', async () => {
    expect((await R.playlistFolder(env(), ' youth ')).id).toBe('youth')
    expect((await R.playlistFolder(env(), 'jan26')).parentId).toBe('y2026')
    await expect(R.playlistFolder(env(), 'Febuary')).rejects.toThrow(/There is no playlist folder "Febuary"/)
  })
})

describe('move_playlist', () => {
  it('refuses a folder and a before in another list, and moves nothing', async () => {
    await expect(act('move_playlist', { id: 'sunday', folderId: 'youth', before: 'easter' })).rejects.toThrow(
      /“Easter” is at the top of the list, not in “Youth”/
    )
    expect((await playlistNamed('Sunday 12 Oct')).folderId).toBeUndefined()
  })

  it('takes playlists and folders by a name only one has', async () => {
    const out = await act('move_playlist', { id: 'Sunday 12 Oct', folderId: 'Youth' })
    expect(out.summary).toBe('Moved “Sunday 12 Oct” to “Youth”')
    expect((await playlistNamed('Sunday 12 Oct')).folderId).toBe('youth')
    await expect(act('move_playlist', { id: 'January', folderId: 'Youth' })).rejects.toThrow(/More than one playlist or playlist folder is called "January"/)
  })

  it('says the list it went into when before decides it', async () => {
    const out = await act('move_playlist', { id: 'Easter', before: 'Youth camp' })
    expect(out.summary).toBe('Moved “Easter” before “Youth camp” in “Youth”')
    expect((await playlistNamed('Easter')).folderId).toBe('youth')
    // A folderId that names the same list as before is fine.
    expect((await act('move_playlist', { id: 'Sunday 12 Oct', folderId: 'youth', before: 'Easter' })).summary).toBe('Moved “Sunday 12 Oct” before “Easter” in “Youth”')
    expect((await act('move_playlist', { id: 'Easter', folderId: null })).summary).toBe('Moved “Easter” to the top of the list')
  })
})

describe('the device an input opens', () => {
  const inputs = (): App['settings']['inputs'] => app.settings.inputs

  it('drops the "Default - " and "Communications - " the system lists its default under', async () => {
    await act('add_input', { kind: 'audio', device: 'Default - Microphone (Realtek(R) Audio)' })
    expect(inputs().audio.at(-1)?.device).toBe('Microphone (Realtek(R) Audio)')
    const id = inputs().audio.at(-1)!.id
    await act('update_input', { input: id, device: 'Communications - Headset (Jabra)' })
    expect(inputs().audio.find((a) => a.id === id)?.device).toBe('Headset (Jabra)')
    await act('add_input', { kind: 'video', device: 'Default - Cam Link 4K' })
    expect(inputs().video.at(-1)?.device).toBe('Cam Link 4K')
  })

  it('refuses the stand-in names shown while the names are hidden', async () => {
    const count = inputs().video.length
    await expect(act('add_input', { kind: 'video', device: 'Camera 1' })).rejects.toThrow(/request_permission/)
    await expect(act('add_input', { kind: 'audio', device: 'Default - Microphone 2' })).rejects.toThrow(/hidden until camera and microphone permission/)
    expect(inputs().video).toHaveLength(count)
    const id = inputs().audio[0].id
    await expect(act('update_input', { input: id, device: 'Microphone 1' })).rejects.toThrow(/request_permission/)
    // A real device whose name only starts like one is kept.
    await act('add_input', { kind: 'audio', device: 'Microphone Array (Intel Smart Sound)' })
    expect(inputs().audio.at(-1)?.device).toBe('Microphone Array (Intel Smart Sound)')
  })

  it('keeps which of two identical cameras an input is when the device is named again, and lets it go for another', async () => {
    await act('add_input', { kind: 'video', device: 'USB Video Device', name: 'Side camera' })
    const side = inputs().video.at(-1)!
    // The second of two, as Settings → Inputs keeps it.
    await app.call('settings:patch', { inputs: { ...inputs(), video: inputs().video.map((v) => (v.id === side.id ? { ...v, deviceIndex: 1 } : v)) } })
    await act('update_input', { input: 'Side camera', device: 'USB Video Device', resolution: '1080' })
    expect(inputs().video.find((v) => v.id === side.id)).toMatchObject({ resolution: '1080', deviceIndex: 1 })
    await act('update_input', { input: 'Side camera', device: 'Cam Link 4K' })
    expect(inputs().video.find((v) => v.id === side.id)?.deviceIndex).toBeUndefined()
  })
})

describe('a video input framed', () => {
  const side = (): App['settings']['inputs']['video'][number] => app.settings.inputs.video.find((v) => v.name === 'Pulpit camera')!

  it('zooms, pans and tilts it, follows the person, and reads back as Settings → Inputs shows it', async () => {
    await act('add_input', { kind: 'video', device: 'Cam Link 4K', name: 'Pulpit camera', zoom: 2 })
    expect(side().framing).toEqual({ zoom: 2, x: 0.5, y: 0.5, follow: false })
    await act('update_input', { input: 'Pulpit camera', pan: -40, tilt: 20, autoFraming: true })
    expect(side().framing).toEqual({ zoom: 2, x: 0.3, y: 0.4, follow: true })
    const read = (await readScope({ scope: 'inputs' }, env())) as { video: Array<{ name: string; framing?: unknown }> }
    expect(read.video.find((v) => v.name === 'Pulpit camera')?.framing).toEqual({ zoom: 2, pan: -40, tilt: 20, autoFraming: true })
    // Back to the whole picture with nothing followed: no framing kept at all.
    await act('update_input', { input: 'Pulpit camera', zoom: 1, pan: 0, tilt: 0, autoFraming: false })
    expect(side().framing).toBeUndefined()
  })

  it('refuses framing on an audio input, and numbers out of range', async () => {
    const audio = app.settings.inputs.audio[0]
    await expect(act('update_input', { input: audio.id, zoom: 2 })).rejects.toThrow(/belong to a video input/)
    await expect(act('update_input', { input: 'Pulpit camera', zoom: 9 })).rejects.toThrow()
    expect(side().framing).toBeUndefined()
  })
})

describe('a video input layer, read', () => {
  it('says which input it shows, how it fits, and its corners', () => {
    const layer: VideoInputLayer = {
      id: 'cam',
      kind: 'videoInput',
      name: 'Pulpit camera',
      rect: { x: 0, y: 0, w: 960, h: 540 },
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      inputId: 'input-1',
      fit: 'cover',
      radius: 24
    }
    expect(layerSummary(layer)).toMatchObject({ kind: 'videoInput', inputId: 'input-1', fit: 'cover', radius: 24 })
    // None picked yet reads as none, not as missing.
    const none = layerSummary({ ...layer, inputId: null, radius: 0 })
    expect(none.inputId).toBeNull()
    expect('radius' in none).toBe(false)
  })
})
