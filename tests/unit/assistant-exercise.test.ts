/**
 * Every action whose services this harness really runs, run once each.
 *
 * The library, media, the program and the Timer are the app's own services
 * here, in a temp profile; the model is scripted. Each action is called the
 * way a model calls it — `act` through the assistant's loop, so the
 * arguments are checked, the gate holds what it holds (and the card is
 * confirmed), and the executor runs with undo — and its effect is read back
 * through the handlers the screens read, never taken from its own reply.
 *
 * What needs the window, devices, outputs, the network, or the services this
 * harness does not run (settings, Bible, transcription, the recorder, the
 * server, the account, the updater) runs in the real app in
 * tests/e2e/108-assistant-exercise.spec.ts. Between the two every action in
 * the catalog runs; assistant-catalog.test.ts fails for one that does not.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AiCompletionRequest,
  AiCompletionResponse,
  AiToolCall,
  AppTimer,
  AppTimerState,
  AssistantReply,
  Folder,
  Macro,
  MacroCollection,
  MediaAsset,
  Look,
  Message,
  MessageTheme,
  Output,
  Playlist,
  ProgramState,
  Prop,
  Schedule,
  ServiceItem,
  StageLayout,
  TextTemplate,
  Theme,
  ThemeCategory,
  TimerState
} from '../../src/shared/types'
import { SESSION_TIMER_ID } from '../../src/shared/timers'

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
const { createAssistant } = await import('../../src/main/services/ai/assistant')

type App = Awaited<ReturnType<typeof startApp>>

let dir = ''
let app: App
let assistant: ReturnType<typeof createAssistant>
const requests: AiCompletionRequest[] = []
const script: Array<Partial<AiCompletionResponse>> = []
let calls = 0
const CONV = 'exercise'

const complete = async (req: AiCompletionRequest): Promise<AiCompletionResponse> => {
  requests.push(JSON.parse(JSON.stringify(req)) as AiCompletionRequest)
  const next = script.shift()
  return { text: next?.text ?? 'Done.', toolCalls: next?.toolCalls ?? [], model: 'scripted', provider: 'openai' }
}

interface Ran {
  /** What the model was told: read for the ids an action made, never as proof of what it did. */
  result: Record<string, unknown>
  reply: AssistantReply
  /** What the confirmation card said, when one was shown (and confirmed). */
  card?: string
}

/** The answer the model was sent for one call. */
const resultOf = (id: string): Record<string, unknown> => {
  for (const req of [...requests].reverse()) {
    const found = req.messages.find((m) => m.role === 'tool' && m.toolCallId === id)
    if (found) return JSON.parse(found.content) as Record<string, unknown>
  }
  throw new Error(`no result for ${id}`)
}

/**
 * One action, as a model calls it: through `act`, the loop's gate and its
 * card (confirmed), the executor. `said` is the operator's request, for the
 * actions that look in it for a decision.
 */
const exercise = async (action: string, args: Record<string, unknown> = {}, options: { explicit?: boolean; said?: string } = {}): Promise<Ran> => {
  const call: AiToolCall = { id: `ex-${++calls}`, name: 'act', args: { action, args, ...(options.explicit ? { explicit: true } : {}) } }
  script.push({ text: '', toolCalls: [call] }, { text: 'Done.', toolCalls: [] })
  const reply = await assistant.ask(options.said ?? `Please ${action.replace(/_/g, ' ')}.`, {}, CONV)
  let card: string | undefined
  if (reply.confirm) {
    card = reply.confirm.items.map((i) => i.summary).join('; ')
    await assistant.confirm(CONV, reply.confirm.id, true)
  }
  script.length = 0
  const result = resultOf(call.id)
  expect(result, `${action} failed: ${String(result.error ?? '')}`).toMatchObject({ ok: true })
  return { result, reply, card }
}

/** An action that is turned away, and what the model is told of why. */
const refused = async (action: string, args: Record<string, unknown>, why: RegExp): Promise<void> => {
  const call: AiToolCall = { id: `ex-${++calls}`, name: 'act', args: { action, args, explicit: true } }
  script.push({ text: '', toolCalls: [call] }, { text: 'Done.', toolCalls: [] })
  await assistant.ask(`Please ${action.replace(/_/g, ' ')}.`, {}, CONV)
  script.length = 0
  const result = resultOf(call.id)
  expect(result.ok, `${action} went through`).toBe(false)
  expect(String(result.error)).toMatch(why)
}

/** What the model is told when it looks at a scope. */
const told = async <T>(args: Record<string, unknown>): Promise<T> => {
  const call: AiToolCall = { id: `ex-${++calls}`, name: 'read', args }
  script.push({ text: '', toolCalls: [call] }, { text: 'Done.', toolCalls: [] })
  await assistant.ask('What is there?', {}, CONV)
  script.length = 0
  return resultOf(call.id) as T
}

/* -------------------------------------------------------------- reading */

const parts = async <T>(key: string): Promise<T[]> => ((await app.call<Record<string, unknown>>('library:parts', [key], null))[key] as T[]) ?? []
const items = (): Promise<ServiceItem[]> => parts<ServiceItem>('items')
const item = async (id: unknown): Promise<ServiceItem> => {
  const found = (await items()).find((i) => i.id === id)
  if (!found) throw new Error(`no item ${String(id)}`)
  return found
}
const named = async (name: string): Promise<ServiceItem> => {
  const found = (await items()).find((i) => i.name === name)
  if (!found) throw new Error(`no item ${name}`)
  return found
}
const playlist = async (id: unknown): Promise<Playlist | undefined> => (await parts<Playlist>('playlists')).find((p) => p.id === id)
const schedule = async (id: unknown): Promise<Schedule | undefined> => (await parts<Schedule>('schedules')).find((s) => s.id === id)
const trash = async (): Promise<Array<{ id: string; name: string }>> => (await app.call<{ deleted?: Array<{ id: string; name: string }> }>('library:parts', ['trash'], null)).deleted ?? []
const shelves = async (): Promise<Folder[]> => (await app.call<{ mediaFolders?: Folder[] }>('library:parts', ['media'], null)).mediaFolders ?? []
const mediaList = (): Promise<MediaAsset[]> => app.call<MediaAsset[]>('media:list')
const words = (s: ServiceItem['slides'][number]): string =>
  s.layers
    .filter((l): l is Extract<typeof l, { kind: 'text' }> => l.kind === 'text')
    .map((l) => l.text)
    .join('\n')

/** A picture attached to the conversation, as the drawer attaches one: into the media library. */
const attachPicture = async (name: string, w = 64, h = 32): Promise<{ id: string; assetId: string }> => {
  const file = join(dir, name)
  writeFileSync(file, pngBytes(name, w, h))
  const [held] = await assistant.attach(CONV, [file])
  expect(held.assetId, `${name} was not taken into the media library`).toBeTruthy()
  return { id: held.id, assetId: held.assetId as string }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-exercise-'))
  app = await startApp(dir)
  assistant = createAssistant({
    ctx: app.ctx,
    complete,
    defaults: () => ({ provider: 'openai', model: 'scripted' }),
    configured: () => true,
    proofread: async (text) => ({ text, changes: [] })
  })
})

afterAll(async () => {
  assistant?.dispose()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

/* ------------------------------------------------------------- library */

describe('library', () => {
  let itemId = ''
  let copyId = ''

  it('create_item, update_item, duplicate_item', async () => {
    const folder = (await parts<Folder>('folders')).find((f) => f.name === 'Presentations') as Folder
    const made = await exercise('create_item', { name: 'Ex item', slides: ['One', 'Two'], folderId: folder.id })
    itemId = made.result.itemId as string
    const created = await item(itemId)
    expect(created).toMatchObject({ name: 'Ex item', kind: 'presentation', folderId: folder.id })
    expect(created.slides.map(words)).toEqual(['One', 'Two'])

    await exercise('update_item', { itemId, name: 'Ex item 2', tags: ['ex'], artist: 'Someone' })
    expect(await item(itemId)).toMatchObject({ name: 'Ex item 2', tags: ['ex'], artist: 'Someone' })

    await exercise('duplicate_item', { itemId })
    const copy = (await items()).find((i) => i.name === 'Ex item 2 copy')
    expect(copy?.slides.map(words)).toEqual(['One', 'Two'])
    copyId = copy?.id ?? ''
  })

  it('delete_item, restore_deleted, purge_deleted', async () => {
    const del = await exercise('delete_item', { itemId: copyId })
    expect(del.card).toMatch(/Delete “Ex item 2 copy”/)
    expect((await items()).some((i) => i.id === copyId)).toBe(false)
    expect((await trash()).some((t) => t.id === copyId)).toBe(true)

    await exercise('restore_deleted', { id: copyId })
    expect((await items()).some((i) => i.id === copyId)).toBe(true)

    await exercise('delete_item', { itemId: copyId })
    const purge = await exercise('purge_deleted', { id: copyId })
    expect(purge.card).toMatch(/for good/)
    expect((await trash()).some((t) => t.id === copyId)).toBe(false)
    expect((await items()).some((i) => i.id === copyId)).toBe(false)
  })

  it('create_folder, update_folder, duplicate_folder, delete_folder', async () => {
    const songs = (await parts<Folder>('folders')).find((f) => f.name === 'Songs') as Folder
    const made = await exercise('create_folder', { name: 'Ex folder' })
    const folderId = made.result.folderId as string
    expect((await parts<Folder>('folders')).find((f) => f.id === folderId)).toMatchObject({ name: 'Ex folder', parentId: null })
    await exercise('update_folder', { folderId, name: 'Ex folder 2', parentId: songs.id })
    expect((await parts<Folder>('folders')).find((f) => f.id === folderId)).toMatchObject({ name: 'Ex folder 2', parentId: songs.id })

    // With what is in it, undone in one go: the copies, not what they were made from.
    await exercise('create_item', { name: 'Ex inside', slides: ['One'], folderId })
    const before = { folders: await parts<Folder>('folders'), items: await items() }
    const doubled = await exercise('duplicate_folder', { folderId })
    expect(doubled.result.done).toBe('Copied folder “Ex folder 2” as “Ex folder 2 copy”, with 1 item')
    expect((await items()).find((i) => i.folderId === doubled.result.folderId)?.name).toBe('Ex inside')
    await exercise('undo_last')
    expect(await parts<Folder>('folders')).toEqual(before.folders)
    expect((await items()).map((i) => i.id)).toEqual(before.items.map((i) => i.id))

    await exercise('delete_folder', { folderId })
    expect((await parts<Folder>('folders')).some((f) => f.id === folderId)).toBe(false)
  })

  it('create_playlist_folder, rename_playlist_folder, move_playlist, duplicate_playlist_folder, delete_playlist_folder', async () => {
    type PF = { id: string; name: string; parentId: string | null; position?: number }
    const made = await exercise('create_playlist_folder', { name: 'Ex Sundays' })
    const folderId = made.result.playlistFolderId as string
    expect((await parts<PF>('playlistFolders')).find((f) => f.id === folderId)).toMatchObject({ name: 'Ex Sundays', parentId: null })
    await exercise('rename_playlist_folder', { folderId, name: 'Ex October' })
    expect((await parts<PF>('playlistFolders')).find((f) => f.id === folderId)?.name).toBe('Ex October')

    // A playlist made in it, and one moved into it before that one.
    const first = (await exercise('create_playlist', { name: 'Ex 5 Oct', folderId })).result.playlistId as string
    const second = (await exercise('create_playlist', { name: 'Ex 12 Oct' })).result.playlistId as string
    expect((await playlist(first))?.folderId).toBe(folderId)
    await exercise('move_playlist', { id: second, before: first })
    expect((await playlist(second))?.folderId).toBe(folderId)
    expect((await playlist(second))!.position!).toBeLessThan((await playlist(first))!.position!)
    // Out to the top of the list again.
    await exercise('move_playlist', { id: second, folderId: null })
    expect((await playlist(second))?.folderId).toBeUndefined()

    const lists = await parts<Playlist>('playlists')
    const doubled = await exercise('duplicate_playlist_folder', { folderId })
    expect(doubled.result.done).toBe('Copied the playlist folder “Ex October” as “Ex October copy”, with 1 playlist')
    expect((await parts<Playlist>('playlists')).filter((p) => p.folderId === doubled.result.folderId).map((p) => p.name)).toEqual(['Ex 5 Oct'])
    await exercise('undo_last')
    expect((await parts<PF>('playlistFolders')).some((f) => f.id === doubled.result.folderId)).toBe(false)
    expect((await parts<Playlist>('playlists')).map((p) => p.id).sort()).toEqual(lists.map((p) => p.id).sort())

    // Deleted with what it holds: its playlist to Recovery.
    const gone = await exercise('delete_playlist_folder', { folderId }, { explicit: true })
    expect(gone.card).toMatch(/Delete the playlist folder “Ex October” and its 1 playlist/)
    expect((await parts<PF>('playlistFolders')).some((f) => f.id === folderId)).toBe(false)
    expect(await playlist(first)).toBeUndefined()
    expect((await trash()).some((t) => t.id === first)).toBe(true)
    await exercise('delete_playlist', { playlistId: second }, { explicit: true })
  })

  it('create_playlist, update_playlist, add_to_playlist, remove_from_playlist, reorder_playlist', async () => {
    const grace = await named('Amazing Grace')
    const sermon = await named('Sample Sermon')
    const made = await exercise('create_playlist', { name: 'Ex order', itemIds: [grace.id, sermon.id] })
    const pid = made.result.playlistId as string
    expect((await playlist(pid))?.itemIds).toEqual([grace.id, sermon.id])

    await exercise('update_playlist', { playlistId: pid, name: 'Ex order 2', date: '2026-10-04', notes: 'Bring candles' })
    expect(await playlist(pid)).toMatchObject({ name: 'Ex order 2', date: '2026-10-04', notes: 'Bring candles' })

    await exercise('add_to_playlist', { playlistId: pid, itemIds: [itemId], at: 0 })
    expect((await playlist(pid))?.itemIds).toEqual([itemId, grace.id, sermon.id])

    const removed = await exercise('remove_from_playlist', { playlistId: pid, itemIds: [itemId] })
    expect(removed.card).toMatch(/Take “Ex item 2” out of the running order “Ex order 2”/)
    expect((await playlist(pid))?.itemIds).toEqual([grace.id, sermon.id])

    const reordered = await exercise('reorder_playlist', { playlistId: pid, order: [sermon.id, grace.id] })
    expect(reordered.card).toMatch(/Amazing Grace, Sample Sermon → Sample Sermon, Amazing Grace/)
    expect((await playlist(pid))?.itemIds).toEqual([sermon.id, grace.id])
  })

  it('add_playlist_heading, rename_playlist_heading, delete_playlist', async () => {
    const pl = (await parts<Playlist>('playlists')).find((p) => p.name === 'Ex order 2') as Playlist
    const made = await exercise('add_playlist_heading', { playlistId: pl.id, name: 'Worship', at: 0 })
    const headingId = made.result.headingId as string
    const withHeading = await playlist(pl.id)
    expect(withHeading?.itemIds[0]).toBe(headingId)
    expect(withHeading?.separators?.find((s) => s.id === headingId)?.name).toBe('Worship')

    await exercise('rename_playlist_heading', { playlistId: pl.id, headingId, name: 'Praise' })
    expect((await playlist(pl.id))?.separators?.find((s) => s.id === headingId)?.name).toBe('Praise')

    await exercise('delete_playlist', { playlistId: pl.id })
    expect(await playlist(pl.id)).toBeUndefined()
    expect((await trash()).some((t) => t.id === pl.id)).toBe(true)
  })

  it('create_template, update_template, delete_template', async () => {
    const made = await exercise('create_template', { name: 'Ex template', processing: 'simple', simpleSplit: 'line', initials: 'Ex' })
    const templateId = made.result.templateId as string
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === templateId)).toMatchObject({ name: 'Ex template', processing: 'simple', simpleSplit: 'line' })

    const updated = await exercise('update_template', { templateId, simpleSplit: 'paragraph' })
    expect(updated.card).toMatch(/simpleSplit line → paragraph/)
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === templateId)?.simpleSplit).toBe('paragraph')

    await exercise('delete_template', { templateId })
    expect((await parts<TextTemplate>('templates')).some((t) => t.id === templateId)).toBe(false)
  })

  it('a number of lines means every that many lines, however the split was named', async () => {
    // Found live: asked for "every two lines on a slide", a model gave everyN 2 with the line split, and got one line a slide.
    const two = await exercise('create_template', { name: 'Ex two lines', simpleSplit: 'line', everyN: 2 })
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === two.result.templateId)).toMatchObject({ simpleSplit: 'everyN', everyN: 2 })
    const three = await exercise('create_template', { name: 'Ex three lines', everyN: 3 })
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === three.result.templateId)).toMatchObject({ simpleSplit: 'everyN', everyN: 3 })
    await exercise('update_template', { templateId: three.result.templateId, everyN: 4 })
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === three.result.templateId)).toMatchObject({ simpleSplit: 'everyN', everyN: 4 })
    // One line a slide stays one line a slide.
    const one = await exercise('create_template', { name: 'Ex one line', simpleSplit: 'line' })
    expect((await parts<TextTemplate>('templates')).find((t) => t.id === one.result.templateId)?.simpleSplit).toBe('line')
  })

  it('search_library finds what the library search finds', async () => {
    const ran = await exercise('search_library', { query: 'Amazing Grace' })
    const direct = await app.call<Array<{ id: string }>>('library:search', 'Amazing Grace')
    const told = JSON.stringify(ran.result)
    expect(direct.length).toBeGreaterThan(0)
    for (const hit of direct.slice(0, 5)) expect(told).toContain(hit.id)
  })
})

/* -------------------------------------------------------------- slides */

describe('slides and layers', () => {
  let itemId = ''
  let picture = ''

  it('add_slides, add_media_slides, update_slide', async () => {
    const made = await exercise('create_item', { name: 'Ex slides', slides: ['First', 'Second', 'Third'] })
    itemId = made.result.itemId as string

    await exercise('add_slides', { itemId, slides: ['Fourth'], at: 3 })
    expect((await item(itemId)).slides.map(words)).toEqual(['First', 'Second', 'Third', 'Fourth'])

    picture = (await attachPicture('ex-slide.png', 1920, 1080)).assetId
    await exercise('add_media_slides', { itemId, assetIds: [picture] })
    const withMedia = await item(itemId)
    expect(withMedia.slides).toHaveLength(5)
    // A picture put on a slide is a layer filling it; the background only when asked for.
    expect(withMedia.slides[4].background.type).toBe('none')
    expect(withMedia.slides[4].layers).toEqual([expect.objectContaining({ kind: 'image', assetId: picture, rect: { x: 0, y: 0, w: 1920, h: 1080 } })])
    await exercise('add_media_slides', { itemId, assetIds: [picture], background: true })
    const asBackground = (await item(itemId)).slides[5]
    expect(asBackground.background).toMatchObject({ assetId: picture })
    expect(asBackground.layers).toEqual([])
    await exercise('delete_slides', { itemId, slides: [5] })

    const reworded = await exercise('update_slide', { itemId, slide: 0, text: 'First, reworded', notes: 'Read slowly.' })
    expect(reworded.card).toMatch(/Replace the words of “Ex slides” slide 1: “First” → “First, reworded”/)
    expect((await item(itemId)).slides[0]).toMatchObject({ notes: 'Read slowly.' })
    expect(words((await item(itemId)).slides[0])).toBe('First, reworded')

    // A video background, then only how it plays: the clip stays, and its sound comes on for the audience screens.
    const clipFile = join(dir, 'ex-clip.mp4')
    writeFileSync(clipFile, Buffer.from('not really a clip'))
    const [clip] = await app.call<Array<{ id: string; kind: string }>>('media:import', [clipFile])
    expect(clip.kind).toBe('video')
    await exercise('update_slide', { itemId, slide: 1, background: { assetId: clip.id, loop: true, autoplay: true } })
    expect((await item(itemId)).slides[1].background).toMatchObject({ type: 'video', assetId: clip.id, loop: true, autoplay: true })
    await exercise('update_slide', { itemId, slide: 1, background: { muted: false, loop: false } })
    expect((await item(itemId)).slides[1].background).toMatchObject({ type: 'video', assetId: clip.id, loop: false, autoplay: true, muted: false })
  })

  it('disable_slides, and back', async () => {
    await exercise('disable_slides', { itemId, slides: [1, 2] })
    expect((await item(itemId)).slides.map((s) => s.disabled ?? false).slice(0, 4)).toEqual([false, true, true, false])
    await exercise('disable_slides', { itemId, slides: [1, 2], disabled: false })
    expect((await item(itemId)).slides.some((s) => s.disabled)).toBe(false)
  })

  it('set_go_to_next: every slide, one of them, the loop, and none again', async () => {
    await exercise('set_go_to_next', { itemId, seconds: 8 })
    expect((await item(itemId)).goToNext).toEqual({ seconds: 8, loop: true })
    await exercise('set_go_to_next', { itemId, slides: [1], seconds: null, loop: false })
    const mixed = await item(itemId)
    expect(mixed.goToNext).toEqual({ seconds: 8, loop: false })
    expect(mixed.slides[1].goToNext).toBeNull()
    expect(await told({ scope: 'item', id: itemId })).toMatchObject({ goToNext: { seconds: 8, loop: false }, slides: expect.arrayContaining([expect.objectContaining({ index: 1, goToNextSeconds: null })]) })
    await refused('set_go_to_next', { itemId, slides: [1], loop: true }, /give seconds too/)
    await refused('set_go_to_next', { itemId }, /Give seconds/)

    await exercise('set_go_to_next', { itemId, seconds: null })
    expect((await item(itemId)).goToNext).toBeUndefined()
    expect((await item(itemId)).slides.some((s) => 'goToNext' in s)).toBe(false)
  })

  it('delete_slides, move_slide, duplicate_slide', async () => {
    await exercise('delete_slides', { itemId, slides: [4] })
    expect((await item(itemId)).slides.map(words)).toEqual(['First, reworded', 'Second', 'Third', 'Fourth'])

    await exercise('move_slide', { itemId, from: 0, to: 2 })
    expect((await item(itemId)).slides.map(words)).toEqual(['Second', 'Third', 'First, reworded', 'Fourth'])

    await exercise('duplicate_slide', { itemId, slide: 1 })
    const after = await item(itemId)
    expect(after.slides.map(words)).toEqual(['Second', 'Third', 'Third', 'First, reworded', 'Fourth'])
    expect(after.slides[2].id).not.toBe(after.slides[1].id)
  })

  it('a copy put at the end, and a slide moved to the end, by name of place', async () => {
    // Found live: "copy slide 2 to the end" was a copy and a move to index 5, the end of the six slides the model had seen.
    const copied = await exercise('duplicate_slide', { itemId, slide: 0, at: 'end' })
    const now = await item(itemId)
    expect(now.slides.map(words)).toEqual(['Second', 'Third', 'Third', 'First, reworded', 'Fourth', 'Second'])
    expect(copied.reply.log?.[0].summary).toBe('Copied slide 1 of “Ex slides” to position 6 of 6')

    await exercise('move_slide', { itemId, from: 1, to: 'end' })
    expect((await item(itemId)).slides.map(words)).toEqual(['Second', 'Third', 'First, reworded', 'Fourth', 'Second', 'Third'])
  })

  it('add_layer, update_layer, arrange_layer, remove_layer', async () => {
    await exercise('add_layer', { itemId, slide: 0, layer: { kind: 'text', name: 'Caption', text: 'Caption', position: 'bottom', size: 'small' } })
    const layerOf = async (): Promise<ServiceItem['slides'][number]['layers'][number] | undefined> => (await item(itemId)).slides[0].layers.find((l) => l.name === 'Caption')
    expect(await layerOf()).toMatchObject({ kind: 'text', text: 'Caption' })

    const changed = await exercise('update_layer', { itemId, slide: 0, layerId: 'Caption', changes: { text: 'Caption, changed' } })
    expect(changed.card).toMatch(/Replace the words of “Caption”/)
    expect(await layerOf()).toMatchObject({ text: 'Caption, changed' })

    // Turned, locked in place and given an entrance; then the entrance and the lock taken off again.
    await exercise('update_layer', { itemId, slide: 0, layerId: 'Caption', changes: { rotation: 15, locked: true, entrance: 'rise' } })
    expect(await layerOf()).toMatchObject({ rotation: 15, locked: true, entrance: 'rise' })
    await exercise('update_layer', { itemId, slide: 0, layerId: 'Caption', changes: { entrance: 'none', locked: false } })
    const plain = await layerOf()
    expect(plain).toMatchObject({ rotation: 15, locked: false })
    expect(plain && 'entrance' in plain).toBe(false)

    await exercise('arrange_layer', { itemId, slide: 0, layerId: 'Caption', to: 'back' })
    expect((await item(itemId)).slides[0].layers[0].name).toBe('Caption')

    const removed = await exercise('remove_layer', { itemId, slide: 0, layerId: 'Caption' })
    expect(removed.card).toMatch(/Remove the text layer “Caption”/)
    expect(await layerOf()).toBeUndefined()
  })

  it('set_slide_actions, add_slide_action, remove_slide_action', async () => {
    await exercise('set_slide_actions', { itemId, slide: 0, actions: [{ kind: 'clear', target: 'props' }] })
    expect((await item(itemId)).slides[0].actions).toEqual([expect.objectContaining({ kind: 'clear', target: 'props' })])

    await exercise('add_slide_action', { itemId, slide: 0, action: { kind: 'clear', target: 'media' } })
    const two = (await item(itemId)).slides[0].actions ?? []
    expect(two.map((a) => (a.kind === 'clear' ? a.target : a.kind))).toEqual(['props', 'media'])

    const removed = await exercise('remove_slide_action', { itemId, slide: 0, actionId: two[0].id })
    expect(removed.card).toMatch(/Take the clear \(props\) action off/)
    expect((await item(itemId)).slides[0].actions?.map((a) => (a.kind === 'clear' ? a.target : a.kind))).toEqual(['media'])
  })
})

/* ------------------------------------------------------- themes, looks */

describe('themes', () => {
  it('create_theme, update_theme, duplicate_theme, apply_theme, delete_theme', async () => {
    const made = await exercise('create_theme', { name: 'Ex theme', background: '#0b1d3a', textStyle: { color: '#d4af37', fontSize: 90 } })
    const themeId = made.result.themeId as string
    const theme = async (id: string): Promise<Theme | undefined> => (await parts<Theme>('themes')).find((t) => t.id === id)
    expect(await theme(themeId)).toMatchObject({ name: 'Ex theme', background: { type: 'solid', value: '#0b1d3a' } })
    expect((await theme(themeId))?.textStyle).toMatchObject({ color: '#d4af37', fontSize: 90 })

    const updated = await exercise('update_theme', { themeId, textStyle: { fontSize: 100 } })
    expect(updated.card).toMatch(/fontSize 90 → 100/)
    expect((await theme(themeId))?.textStyle.fontSize).toBe(100)

    // The words' opacity, turn and entrance: kept by the theme, and given to the slides that wear it.
    await exercise('update_theme', { themeId, textOpacity: 0.8, textRotation: 5, textEntrance: 'fade' })
    expect(await theme(themeId)).toMatchObject({ textOpacity: 0.8, textRotation: 5, textEntrance: 'fade' })

    const copy = await exercise('duplicate_theme', { themeId, name: 'Ex theme copy' })
    expect(await theme(copy.result.themeId as string)).toMatchObject({ name: 'Ex theme copy', system: false })

    const target = await exercise('create_item', { name: 'Ex themed', themeId: null, slides: ['Words'] })
    const applied = await exercise('apply_theme', { itemId: target.result.itemId, themeId })
    expect(applied.card).toMatch(/Restyle 1 of the 1 slides of “Ex themed” in “Ex theme”/)
    const themed = await item(target.result.itemId)
    expect(themed.themeId).toBe(themeId)
    expect(themed.slides[0].background).toMatchObject({ type: 'solid', value: '#0b1d3a' })
    expect(themed.slides[0].layers.find((l) => l.kind === 'text')).toMatchObject({ opacity: 0.8, rotation: 5, entrance: 'fade' })

    // null (or none) hands each back to the slide.
    await exercise('update_theme', { themeId, textRotation: null, textEntrance: 'none' })
    const plainer = await theme(themeId)
    expect(plainer?.textOpacity).toBe(0.8)
    expect(plainer && ('textRotation' in plainer || 'textEntrance' in plainer)).toBe(false)

    await exercise('delete_theme', { themeId: copy.result.themeId })
    expect(await theme(copy.result.themeId as string)).toBeUndefined()
  })

  it('a theme’s named text boxes: added, styling slides’ boxes of that name or kind, changed and taken off', async () => {
    const made = await exercise('create_theme', {
      name: 'Ex points',
      textStyle: { fontSize: 70 },
      textBoxes: [{ name: 'points-title', textStyle: { fontSize: 44, color: '#f5b942' }, rect: { x: 96, y: 30, w: 1728, h: 120 }, sampleText: 'Point' }]
    })
    const themeId = made.result.themeId as string
    const theme = async (): Promise<Theme | undefined> => (await parts<Theme>('themes')).find((t) => t.id === themeId)
    expect((await theme())?.textSlots?.map((s) => [s.name, s.style.fontSize, s.rect?.y])).toEqual([['points-title', 44, 30]])

    // A slide whose title box is called Title takes the points-title box: its name says it is a title.
    const target = await exercise('create_item', { name: 'Ex testimony', themeId: null, slides: [{ layers: [
      { kind: 'text', name: 'Title', text: 'Testimony 1 of 5', position: 'top', size: 'small' },
      { kind: 'text', name: 'Text', text: 'I want to thank the Lord', position: 'center', size: 'large' }
    ] }] })
    await exercise('apply_theme', { itemId: target.result.itemId, themeId })
    const layers = (await item(target.result.itemId)).slides[0].layers
    expect(layers.map((l) => (l.kind === 'text' ? [l.name, l.style.fontSize] : null))).toEqual([['Title', 44], ['Text', 70]])
    expect(layers[0].rect).toMatchObject({ y: 30, h: 120 })

    const changed = await exercise('update_theme', { themeId, textBoxes: [{ name: 'Points Title', opacity: 0.8 }, { name: 'Reference', textStyle: { fontSize: 30 } }] })
    expect(changed.card).toMatch(/text boxes points-title → points-title, Reference|Restyle/)
    expect((await theme())?.textSlots?.map((s) => [s.name, s.opacity])).toEqual([['Points Title', 0.8], ['Reference', undefined]])

    await exercise('update_theme', { themeId, removeTextBoxes: ['reference', 'points title'] })
    expect((await theme())?.textSlots).toBeUndefined()
  })
})

describe('theme categories', () => {
  it('create_theme_category, rename_theme_category, delete_theme_category, and themes filed in them', async () => {
    const category = async (id: string): Promise<ThemeCategory | undefined> => (await parts<ThemeCategory>('themeCategories')).find((c) => c.id === id)
    const theme = async (id: string): Promise<Theme | undefined> => (await parts<Theme>('themes')).find((t) => t.id === id)

    const made = await exercise('create_theme_category', { name: 'Christmas' })
    const categoryId = made.result.categoryId as string
    expect(await category(categoryId)).toMatchObject({ name: 'Christmas' })

    // Filed by the category's name, as the operator says it.
    const carols = await exercise('create_theme', { name: 'Ex carols', categoryId: 'Christmas', background: '#7a1020' })
    const carolsId = carols.result.themeId as string
    expect((await theme(carolsId))?.categoryId).toBe(categoryId)

    // A copy stays where its original is, unless told.
    const copy = await exercise('duplicate_theme', { themeId: carolsId, name: 'Ex carols 2' })
    expect((await theme(copy.result.themeId as string))?.categoryId).toBe(categoryId)
    const mine = await exercise('duplicate_theme', { themeId: carolsId, name: 'Ex carols mine', categoryId: 'My themes' })
    expect((await theme(mine.result.themeId as string))?.categoryId).toBe('category-mine')
    await exercise('update_theme', { themeId: mine.result.themeId, categoryId: null })
    expect((await theme(mine.result.themeId as string))?.categoryId).toBeUndefined()

    await exercise('rename_theme_category', { categoryId, name: 'Advent' })
    expect(await category(categoryId)).toMatchObject({ name: 'Advent' })

    // Its themes are kept, back in My themes.
    const deleted = await exercise('delete_theme_category', { categoryId: 'Advent' })
    expect(deleted.card).toMatch(/Delete the theme category “Advent” \(its 2 themes go back to System or My themes\)/)
    expect(await category(categoryId)).toBeUndefined()
    expect((await theme(carolsId))?.categoryId).toBeUndefined()
    expect(await theme(copy.result.themeId as string)).toBeTruthy()
  })
})

describe('verses and AI notes', () => {
  it('set_scripture_theme, set_notes_theme: the default, a screen with the boxes that take the words, and a saved look', async () => {
    const display = (): Record<string, unknown> => app.settings.display as unknown as Record<string, unknown>
    const screens = (): Promise<Output[]> => app.call<Output[]>('program:outputs')
    if (!(await screens()).some((o) => o.name === 'Livestream')) await app.call('program:setupScreens')
    const livestream = (await screens()).find((o) => o.name === 'Livestream') as Output

    // The default every screen without its own uses; "Full screen" is a scripture theme too, so the AI notes one is taken.
    await exercise('set_scripture_theme', { themeId: 'layout-scripture-upper-half' })
    expect(display().scriptureLayoutId).toBe('layout-scripture-upper-half')
    await exercise('set_notes_theme', { themeId: 'Full screen' })
    expect(display().notesLayoutId).toBe('layout-notes-full-screen')
    await exercise('set_scripture_theme', { themeId: 'layout-scripture' })
    await exercise('set_notes_theme', { themeId: 'layout-notes' })

    // A theme of the church's own, its boxes named its own way.
    const made = await exercise('create_theme', {
      name: 'Ex verses',
      categoryId: 'Scripture',
      textBoxes: [
        { name: 'Big verse', rect: { x: 96, y: 300, w: 1728, h: 400 } },
        { name: 'Citation', rect: { x: 96, y: 760, w: 1728, h: 100 } }
      ]
    })
    const themeId = made.result.themeId as string
    const slots = Object.fromEntries(((await parts<Theme>('themes')).find((t) => t.id === themeId)?.textSlots ?? []).map((s) => [s.name, s.id]))
    const set = await exercise('set_scripture_theme', { outputId: livestream.id, themeId: 'Ex verses', verseBox: 'big verse', referenceBox: 'Citation' })
    expect(set.result.done).toBe('Verses on “Livestream” are set in “Ex verses”: the verse in Big verse, the reference in Citation')
    expect((await screens()).find((o) => o.id === livestream.id)).toMatchObject({ scriptureLayoutId: themeId, scriptureBoxes: { verse: slots['Big verse'], reference: slots.Citation } })

    // No reference at all; then the Text box again, which is no mapping of its own.
    await exercise('set_scripture_theme', { outputId: livestream.id, referenceBox: null })
    expect((await screens()).find((o) => o.id === livestream.id)?.scriptureBoxes).toEqual({ verse: slots['Big verse'], reference: null })
    await exercise('set_scripture_theme', { outputId: livestream.id, verseBox: 'Text' })
    expect((await screens()).find((o) => o.id === livestream.id)?.scriptureBoxes).toEqual({ reference: null })

    // AI notes: a theme of their own, with no label.
    await exercise('set_notes_theme', { outputId: livestream.id, themeId: 'layout-notes-quote', labelBox: null })
    expect((await screens()).find((o) => o.id === livestream.id)).toMatchObject({ notesLayoutId: 'layout-notes-quote', notesBoxes: { label: null } })

    // A saved look's screen, not the screen as it is.
    const look = await app.call<Look>('program:newLook', 'Ex sermon')
    await exercise('set_scripture_theme', { lookId: 'Ex sermon', outputId: livestream.id, themeId: 'layout-scripture-left' })
    const saved = (await app.call<{ looks: Look[] }>('program:looks')).looks.find((l) => l.id === look.id)
    expect(saved?.screens[livestream.id]).toMatchObject({ scriptureLayoutId: 'layout-scripture-left' })
    // The look's screen took a new theme: the boxes of the old one are let go, the "no reference" stays.
    expect(saved?.screens[livestream.id]?.scriptureBoxes).toEqual({ reference: null })
    await exercise('set_notes_theme', { lookId: look.id, outputId: livestream.id, themeId: null })
    expect((await app.call<{ looks: Look[] }>('program:looks')).looks.find((l) => l.id === look.id)?.screens[livestream.id]?.notesLayoutId).toBeNull()
  })
})

describe('stage layouts', () => {
  it('create_stage_layout, update_stage_layout, add/update/remove_stage_object, duplicate_stage_layout, delete_stage_layout', async () => {
    const made = await exercise('create_stage_layout', { name: 'Ex stage', background: '#000000', objects: [{ kind: 'clock', position: 'top-right', size: 'small' }] })
    const layoutId = made.result.layoutId as string
    const stage = async (id: string): Promise<StageLayout | undefined> => (await parts<StageLayout>('stageLayouts')).find((l) => l.id === id)
    expect((await stage(layoutId))?.objects.map((o) => o.kind)).toEqual(['clock'])

    const updated = await exercise('update_stage_layout', { layoutId, background: '#101010' })
    expect(updated.card).toMatch(/from #000000 to #101010/)
    expect((await stage(layoutId))?.background).toBe('#101010')

    const added = await exercise('add_stage_object', { layoutId, object: { kind: 'text', text: 'Hello band', position: 'bottom', size: 'small' } })
    const objectId = added.result.objectId as string
    expect((await stage(layoutId))?.objects.find((o) => o.id === objectId)).toMatchObject({ kind: 'text', text: 'Hello band' })

    const changed = await exercise('update_stage_object', { layoutId, objectId, changes: { text: 'Hello choir' } })
    expect(changed.card).toMatch(/text Hello band → Hello choir/)
    expect((await stage(layoutId))?.objects.find((o) => o.id === objectId)).toMatchObject({ text: 'Hello choir' })

    await exercise('remove_stage_object', { layoutId, objectId })
    expect((await stage(layoutId))?.objects.some((o) => o.id === objectId)).toBe(false)

    const copy = await exercise('duplicate_stage_layout', { layoutId })
    const copied = await stage(copy.result.layoutId as string)
    expect(copied?.name).toMatch(/Ex stage/)
    expect(copied?.objects.map((o) => o.kind)).toEqual(['clock'])

    await exercise('delete_stage_layout', { layoutId: copy.result.layoutId })
    expect(await stage(copy.result.layoutId as string)).toBeUndefined()
  })
})

/* ----------------------------------------------------- props, messages */

describe('props', () => {
  it('create_prop, update_prop, duplicate_prop, delete_prop', async () => {
    const made = await exercise('create_prop', { name: 'Ex prop', layers: [{ kind: 'text', text: 'Hello', position: 'top-left', size: 'small' }] })
    const propId = made.result.propId as string
    const prop = async (id: string): Promise<Prop | undefined> => (await parts<Prop>('props')).find((p) => p.id === id)
    expect((await prop(propId))?.slide.layers).toEqual([expect.objectContaining({ kind: 'text', text: 'Hello' })])

    await exercise('update_prop', { propId, name: 'Ex prop 2', background: '#222222' })
    expect(await prop(propId)).toMatchObject({ name: 'Ex prop 2', slide: { background: { type: 'solid', value: '#222222' } } })

    const copy = await exercise('duplicate_prop', { propId, name: 'Ex prop copy' })
    expect(await prop(copy.result.propId as string)).toMatchObject({ name: 'Ex prop copy' })

    await exercise('delete_prop', { propId: copy.result.propId })
    expect(await prop(copy.result.propId as string)).toBeUndefined()
  })
})

describe('macros', () => {
  it('create_macro, update_macro, duplicate_macro, place_macro, macro_collection, run_macro, delete_macro', async () => {
    const prop = await exercise('create_prop', { name: 'Ex macro prop', layers: [{ kind: 'text', text: 'Hi', position: 'top-left', size: 'small' }] })
    const propId = prop.result.propId as string
    const macro = async (id: string): Promise<Macro | undefined> => (await parts<Macro>('macros')).find((m) => m.id === id)
    const holding = async (id: string): Promise<string[]> => (await parts<MacroCollection>('macroCollections')).filter((c) => c.macroIds.includes(id)).map((c) => c.id)

    // A colour by its menu name; the model reads back what each action does, by name.
    const made = await exercise('create_macro', { name: 'Ex macro', color: 'Red', icon: 'star', actions: [{ kind: 'clear', target: 'all' }, { kind: 'prop', propId, show: true }] })
    const macroId = made.result.macroId as string
    expect(made.result.actions).toEqual(['Clear all', 'Show prop “Ex macro prop”'])
    expect(await macro(macroId)).toMatchObject({ name: 'Ex macro', color: '#b91c1c', icon: 'star', startup: false, actions: [{ kind: 'clear', target: 'all' }, { kind: 'prop', propId, show: true }] })
    expect(await holding(macroId)).toHaveLength(1)

    await exercise('update_macro', { macroId, name: 'Ex macro 2', startup: true, add: [{ kind: 'stage-message', text: 'Doors open' }], at: 1 })
    expect(await macro(macroId)).toMatchObject({ name: 'Ex macro 2', startup: true })
    expect((await macro(macroId))?.actions.map((a) => a.kind)).toEqual(['stage-message', 'clear', 'prop'])

    // Taking an action out asks first, naming it.
    const cut = await exercise('update_macro', { macroId, remove: [1] })
    expect(cut.card).toContain('Stage message “Doors open”')
    expect((await macro(macroId))?.actions.map((a) => a.kind)).toEqual(['clear', 'prop'])

    const made2 = await exercise('macro_collection', { op: 'create', name: 'Ex collection' })
    const collectionId = made2.result.collectionId as string
    await exercise('place_macro', { macroId, collectionId })
    expect(await holding(macroId)).toHaveLength(2)

    // The copy goes just after the original, in each collection it is in.
    const copy = await exercise('duplicate_macro', { macroId })
    const copyId = copy.result.macroId as string
    expect(await macro(copyId)).toMatchObject({ name: 'Ex macro 2 copy', actions: [{ kind: 'clear' }, { kind: 'prop', propId }] })
    for (const c of await parts<MacroCollection>('macroCollections')) {
      if (c.macroIds.includes(macroId)) expect(c.macroIds.indexOf(copyId)).toBe(c.macroIds.indexOf(macroId) + 1)
    }

    await exercise('place_macro', { macroId: copyId, collectionId, mode: 'remove' })
    expect(await holding(copyId)).not.toContain(collectionId)
    await exercise('place_macro', { macroId: copyId, collectionId, mode: 'move', at: 1 })
    expect(await holding(copyId)).toEqual([collectionId])
    expect((await parts<MacroCollection>('macroCollections')).find((c) => c.id === collectionId)?.macroIds).toEqual([copyId, macroId])
    await exercise('macro_collection', { op: 'rename', collectionId, name: 'Ex renamed' })
    expect((await parts<MacroCollection>('macroCollections')).find((c) => c.id === collectionId)?.name).toBe('Ex renamed')

    // Run: what it does happens on the screens.
    const ran = await exercise('run_macro', { macroId }, { explicit: true })
    expect(ran.result.actions).toBe(2)
    expect((await app.call<ProgramState>('program:state')).props.map((p) => p.id)).toContain(propId)
    await app.call('program:clearProps')

    // Deleted, then undone: back with its actions, in each collection where it was.
    const before = await parts<MacroCollection>('macroCollections')
    const gone = await exercise('delete_macro', { macroId })
    expect(gone.card).toContain('Ex macro 2')
    expect(await macro(macroId)).toBeUndefined()
    expect(await holding(macroId)).toEqual([])
    await exercise('undo_last')
    expect(await macro(macroId)).toMatchObject({ name: 'Ex macro 2', actions: [{ kind: 'clear' }, { kind: 'prop' }] })
    expect(await parts<MacroCollection>('macroCollections')).toEqual(before)

    // A collection deleted keeps its macros in the others.
    await exercise('macro_collection', { op: 'delete', collectionId })
    expect((await parts<MacroCollection>('macroCollections')).some((c) => c.id === collectionId)).toBe(false)
    expect((await holding(copyId)).length).toBeGreaterThan(0)
    await exercise('delete_macro', { macroId: copyId })
    await exercise('delete_macro', { macroId })
  })
})

describe('messages', () => {
  it('create_message, update_message, delete_message', async () => {
    const made = await exercise('create_message', { name: 'Ex message', text: 'Car {Plate}, your lights are on', dismiss: 30 })
    const messageId = made.result.messageId as string
    const message = async (id: string): Promise<Message | undefined> => (await parts<Message>('messages')).find((m) => m.id === id)
    expect(await message(messageId)).toMatchObject({ name: 'Ex message', text: 'Car {Plate}, your lights are on', dismiss: 30 })

    const updated = await exercise('update_message', { messageId, text: 'Car {Plate}, please move it', phonePage: true })
    expect(updated.card).toMatch(/your lights are on” → “Car \{Plate\}, please move it/)
    expect(await message(messageId)).toMatchObject({ text: 'Car {Plate}, please move it', phonePage: true })

    await exercise('delete_message', { messageId })
    expect(await message(messageId)).toBeUndefined()
  })

  it('create_message_theme, update_message_theme, delete_message_theme', async () => {
    const from = (await parts<MessageTheme>('messageThemes'))[0]
    const made = await exercise('create_message_theme', { name: 'Ex banner', from: from.id })
    const themeId = made.result.messageThemeId as string
    const theme = async (id: string): Promise<MessageTheme | undefined> => (await parts<MessageTheme>('messageThemes')).find((t) => t.id === id)
    expect((await theme(themeId))?.slide.layers.length).toBe(from.slide.layers.length)

    const updated = await exercise('update_message_theme', { messageThemeId: themeId, name: 'Ex banner 2', background: '#330000' })
    expect(updated.card).toMatch(/Restyle the message theme “Ex banner”/)
    expect(await theme(themeId)).toMatchObject({ name: 'Ex banner 2', slide: { background: { type: 'solid', value: '#330000' } } })

    await exercise('delete_message_theme', { messageThemeId: themeId })
    expect(await theme(themeId)).toBeUndefined()
  })
})

/* -------------------------------------------------------- schedules */

describe('schedules and the Timer’s switches', () => {
  let scheduleId = ''

  it('create_schedule, add_session, update_session, move_session, remove_session, update_schedule', async () => {
    const made = await exercise(
      'create_schedule',
      { name: 'Ex schedule', startsAt: '10:00', load: false, sessions: [{ name: 'Welcome', minutes: 5, trigger: null }, { name: 'Sermon', minutes: 30, trigger: null }] },
      { said: 'Make a schedule at 10:00: welcome 5 and sermon 30, with no slide triggers.' }
    )
    scheduleId = made.result.scheduleId as string
    expect((await schedule(scheduleId))?.sessions.map((s) => [s.name, s.duration, s.start])).toEqual([
      ['Welcome', 300, '10:00'],
      ['Sermon', 1800, '10:05']
    ])

    await exercise('add_session', { scheduleId, session: { name: 'Closing', minutes: 5, trigger: null } }, { said: 'Add a 5 minute closing at the end, with no slide.' })
    const three = (await schedule(scheduleId))?.sessions ?? []
    expect(three.map((s) => s.name)).toEqual(['Welcome', 'Sermon', 'Closing'])

    await exercise('update_session', { scheduleId, sessionId: three[1].id, changes: { minutes: 35, minister: 'Pastor' } })
    expect((await schedule(scheduleId))?.sessions[1]).toMatchObject({ duration: 2100, minister: 'Pastor' })

    await exercise('move_session', { scheduleId, sessionId: three[2].id, to: 0 })
    expect((await schedule(scheduleId))?.sessions.map((s) => s.name)).toEqual(['Closing', 'Welcome', 'Sermon'])

    const removed = await exercise('remove_session', { scheduleId, sessionId: three[2].id })
    expect(removed.card).toMatch(/Take “Closing” \(5 min\) out of the schedule “Ex schedule”/)
    expect((await schedule(scheduleId))?.sessions.map((s) => s.name)).toEqual(['Welcome', 'Sermon'])

    await exercise('update_schedule', { scheduleId, name: 'Ex schedule 2' })
    expect((await schedule(scheduleId))?.name).toBe('Ex schedule 2')
  })

  it('load_schedule, duplicate_schedule, delete_schedule', async () => {
    await exercise('load_schedule', { scheduleId })
    expect(app.ctx.services.timer?.scheduleId()).toBe(scheduleId)

    const copy = await exercise('duplicate_schedule', { scheduleId, name: 'Ex schedule copy' })
    const copied = await schedule(copy.result.scheduleId)
    expect(copied?.sessions.map((s) => s.name)).toEqual(['Welcome', 'Sermon'])
    expect(copied?.sessions[0].id).not.toBe((await schedule(scheduleId))?.sessions[0].id)

    await exercise('delete_schedule', { scheduleId: copy.result.scheduleId })
    expect(await schedule(copy.result.scheduleId)).toBeUndefined()
  })

  it('a schedule’s timer: the one it is given, none, or the Session timer', async () => {
    const made = await exercise('create_timer', { name: 'Ex service', minutes: 5 })
    const timerId = made.result.timerId as string
    const read = async (): Promise<unknown> => (await told<{ timer: unknown }>({ scope: 'schedule', id: scheduleId })).timer
    expect(await read()).toBe('Session timer')
    await exercise('update_schedule', { scheduleId, timerId: 'Ex service' })
    expect((await schedule(scheduleId))?.timerId).toBe(timerId)
    expect(await read()).toBe('Ex service')

    await exercise('update_schedule', { scheduleId, timerId: null })
    expect((await schedule(scheduleId))?.timerId).toBeNull()
    expect(await read()).toBeNull()

    // The Session timer goes without saying, so a schedule made before there were several reads the same.
    await exercise('update_schedule', { scheduleId, timerId: 'Session timer' })
    expect(await schedule(scheduleId)).not.toHaveProperty('timerId')
    // It is the schedule's: a session takes none of its own.
    const [first] = (await schedule(scheduleId))?.sessions ?? []
    await refused('update_session', { scheduleId, sessionId: first.id, changes: { timerId: 'Ex service' } }, /changes has timerId; a session takes/)
    await exercise('delete_timer', { timerId })
  })

  it('set_timer_options and reset_triggers, read back from the schedule', async () => {
    await exercise('set_timer_options', { autoPlay: true, overrunPolicy: 'shift' })
    expect(await app.call('timer:state')).toMatchObject({ autoPlay: true, overrunPolicy: 'shift' })

    // A session whose trigger has fired, as the schedule marks one.
    const loaded = (await schedule(scheduleId)) as Schedule
    await app.call('timer:setSchedule', { ...loaded, sessions: loaded.sessions.map((s) => ({ ...s, triggered: true })) })
    await exercise('reset_triggers')
    await new Promise((r) => setTimeout(r, 50))
    expect((await schedule(scheduleId))?.sessions.every((s) => !s.triggered)).toBe(true)
  })
})

/* --------------------------------------------------------------- timers */

describe('the timers', () => {
  const timers = (): Promise<AppTimer[]> => parts<AppTimer>('timers')
  const timer = async (id: unknown): Promise<AppTimer | undefined> => (await timers()).find((t) => t.id === id)
  const clock = async (id: unknown): Promise<AppTimerState | undefined> => (await app.call<AppTimerState[]>('timers:states')).find((t) => t.id === id)

  it('create_timer, update_timer, start_timer, pause_timer, reset_timer, delete_timer', async () => {
    const macro = await exercise('create_macro', { name: 'Ex midnight', actions: [{ kind: 'clear', target: 'all' }] })
    const macroId = macro.result.macroId as string

    const made = await exercise('create_timer', { name: 'New {Year}', targetTime: '0:00', actions: [{ atSeconds: 60, macroId }] })
    const timerId = made.result.timerId as string
    expect(await timer(timerId)).toMatchObject({ name: 'New Year', mode: 'countto', targetTime: '00:00', cues: [{ at: 60, action: { kind: 'macro', macroId } }] })
    expect((await clock(timerId))?.running).toBe(false)

    // A second of the same name gets one of its own: a message names a timer.
    const twin = await exercise('create_timer', { name: 'new year', minutes: 5, start: true }, { explicit: true })
    expect(twin.result.name).toBe('new year 2')
    expect(await clock(twin.result.timerId)).toMatchObject({ running: true, seconds: 300 })

    // Another length waits for Reset while it runs.
    const waits = await exercise('update_timer', { timerId: twin.result.timerId, name: 'Doors', minutes: 2 })
    expect(waits.result).toMatchObject({ waitsForReset: true })
    expect(await clock(twin.result.timerId)).toMatchObject({ name: 'Doors', running: true, seconds: 300, pending: true })

    await exercise('pause_timer', { timerId: twin.result.timerId })
    expect((await clock(twin.result.timerId))?.running).toBe(false)
    await exercise('reset_timer', { timerId: twin.result.timerId })
    expect(await clock(twin.result.timerId)).toMatchObject({ running: false, seconds: 120 })
    expect((await clock(twin.result.timerId))?.pending).toBeUndefined()
    await exercise('start_timer', { timerId: 'Doors' })
    expect(await clock(twin.result.timerId)).toMatchObject({ running: true, seconds: 120 })
    // The Session timer has not moved for any of it.
    expect((await app.call<TimerState>('timer:state')).running).toBe(false)

    const gone = await exercise('delete_timer', { timerId: twin.result.timerId })
    expect(gone.card).toContain('Delete the timer “Doors”')
    expect(await timer(twin.result.timerId)).toBeUndefined()
    expect(await clock(twin.result.timerId)).toBeUndefined()
    await exercise('undo_last')
    expect(await timer(twin.result.timerId)).toMatchObject({ name: 'Doors', duration: 120 })

    for (const id of [timerId, twin.result.timerId]) await exercise('delete_timer', { timerId: id })
    await exercise('delete_macro', { macroId })
    expect((await timers()).map((t) => t.id)).toEqual([SESSION_TIMER_ID])
  })

  it('actions: a slide, or anything a slide’s actions can do, at a moment on the clock', async () => {
    const item = (await items()).find((i) => i.slides.length > 1)!
    const made = await exercise('create_timer', {
      name: 'Ex cues',
      minutes: 10,
      actions: [
        { atSeconds: 300, kind: 'clear', target: 'media' },
        { atSeconds: 90, kind: 'stage-message', text: 'Time up' },
        { atSeconds: 0, itemId: item.id, slide: 1 }
      ]
    })
    const timerId = made.result.timerId as string
    expect((await timer(timerId))?.cues.map(({ at, action }) => [at, action])).toEqual([
      [300, { kind: 'clear', target: 'media' }],
      [90, { kind: 'stage-message', text: 'Time up' }],
      [0, { kind: 'slide', itemId: item.id, slideId: item.slides[1].id }]
    ])
    const read = await told<{ timers: Array<{ id: string; actions?: unknown[] }> }>({ scope: 'timer' })
    expect(read.timers.find((t) => t.id === timerId)?.actions).toMatchObject([
      { atSeconds: 300, does: 'Clear media' },
      { atSeconds: 90, kind: 'stage-message', text: 'Time up', does: 'Stage message “Time up”' },
      { atSeconds: 0, itemId: item.id, slide: 1 }
    ])
    await refused('update_timer', { timerId, actions: [{ atSeconds: 10 }] }, /needs an itemId and a slide, or a kind/)
    await refused('update_timer', { timerId, actions: [{ atSeconds: 10, kind: 'nothing' }] }, /is not a slide action/)
    await exercise('delete_timer', { timerId })
  })

  it('set_timer: the timer named, the main one without a name, and a first one where there are none', async () => {
    const other = await exercise('create_timer', { name: 'Ex other', minutes: 1 })
    await exercise('set_timer', { timerId: 'Ex other', minutes: 2, seconds: 30 }, { explicit: true })
    expect(await clock(other.result.timerId)).toMatchObject({ running: true, seconds: 150 })
    await exercise('delete_timer', { timerId: other.result.timerId })

    const set = await exercise('set_timer', { minutes: 7, start: false }, { explicit: true })
    expect(set.result).toMatchObject({ timerId: SESSION_TIMER_ID, name: 'Session timer' })
    expect(await clock(SESSION_TIMER_ID)).toMatchObject({ running: false, seconds: 420 })
    await exercise('start_timer', {}, { explicit: true })
    expect(await clock(SESSION_TIMER_ID)).toMatchObject({ running: true })
    await exercise('reset_timer', {}, { explicit: true })

    await exercise('delete_timer', { timerId: SESSION_TIMER_ID })
    await refused('start_timer', {}, /There are no timers/)
    const first = await exercise('set_timer', { minutes: 3 }, { explicit: true })
    expect(await clock(first.result.timerId)).toMatchObject({ running: true, seconds: 180 })
    await exercise('delete_timer', { timerId: first.result.timerId })
  })
})

/* ---------------------------------------------------------------- media */

describe('media', () => {
  it('import_media, create_shelf, rename_shelf, move_media, update_media, reorder_media, delete_shelf, delete_media, clean_up_media', async () => {
    const made = await exercise('create_shelf', { name: 'Ex shelf' })
    const shelfId = made.result.shelfId as string
    expect((await shelves()).find((s) => s.id === shelfId)?.name).toBe('Ex shelf')

    await exercise('rename_shelf', { shelfId, name: 'Ex shelf 2' })
    expect((await shelves()).find((s) => s.id === shelfId)?.name).toBe('Ex shelf 2')

    const a = await attachPicture('ex-a.png')
    const b = await attachPicture('ex-b.png')
    await exercise('import_media', { attachmentIds: [a.id, b.id], shelfId })
    const onShelf = (await mediaList()).filter((m) => m.folderId === shelfId).map((m) => m.id)
    expect(onShelf.sort()).toEqual([a.assetId, b.assetId].sort())

    await exercise('reorder_media', { assetIds: [b.assetId, a.assetId], shelfId })
    const ordered = (await mediaList()).filter((m) => m.folderId === shelfId).map((m) => m.id)
    expect(ordered).toEqual([b.assetId, a.assetId])

    await exercise('update_media', { assetId: a.assetId, name: 'Ex picture', fit: 'contain' })
    expect((await mediaList()).find((m) => m.id === a.assetId)).toMatchObject({ name: 'Ex picture', fit: 'contain' })

    await exercise('move_media', { assetIds: [a.assetId], shelfId: null })
    expect((await mediaList()).find((m) => m.id === a.assetId)?.folderId ?? null).toBeNull()

    const shelfGone = await exercise('delete_shelf', { shelfId })
    expect(shelfGone.card).toMatch(/Remove the shelf “Ex shelf 2”/)
    expect((await shelves()).some((s) => s.id === shelfId)).toBe(false)
    // Its files move up rather than going.
    expect((await mediaList()).some((m) => m.id === b.assetId)).toBe(true)

    const deleted = await exercise('delete_media', { assetIds: [b.assetId], how: 'file' })
    expect(deleted.card).toMatch(/^Move “ex-b\.png” to the (Recycle Bin|Trash)$/)
    expect((await mediaList()).some((m) => m.id === b.assetId)).toBe(false)

    // The cue alone: off the dock, its file still here, and unused from then on.
    const cue = await exercise('delete_media', { assetIds: [a.assetId], how: 'cue' })
    expect(cue.card).toBe('Take “Ex picture” off the media dock')
    expect((await mediaList()).some((m) => m.id === a.assetId)).toBe(false)
    expect((await app.call<{ ids: string[] }>('media:unused')).ids).toContain(a.assetId)

    const cleaned = await exercise('clean_up_media')
    expect(cleaned.card).toMatch(/^Move \d+ unused media files? \([\d.]+ MB\) to the (Recycle Bin|Trash)$/)
    expect((await app.call<{ ids: string[] }>('media:unused')).ids).toEqual([])
    expect((await exercise('clean_up_media')).result.done).toBe('There is no unused media')
  })
})

/* ---------------------------------------------------------- the assistant */

describe('the assistant itself', () => {
  it('undo_last takes back the last request', async () => {
    const made = await exercise('create_prop', { name: 'Ex undone', layers: [{ kind: 'text', text: 'Gone soon', position: 'center', size: 'small' }] })
    const propId = made.result.propId as string
    expect((await parts<Prop>('props')).some((p) => p.id === propId)).toBe(true)
    await exercise('undo_last')
    expect((await parts<Prop>('props')).some((p) => p.id === propId)).toBe(false)
  })
})
