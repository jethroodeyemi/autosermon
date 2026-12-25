/**
 * The assistant's actions against the real services, in a temp profile.
 *
 * Each domain is driven the way the assistant drives it — arguments checked
 * against the action's schema, then its executor — and what it did is read
 * back from the same handlers the screens read. A representative action or
 * two per domain, the requests the live evaluation makes among them (a logo
 * prop at top right, the ticker reworded and slowed, a schedule with a
 * trigger, the livestream green and lower third), and undo of each kind.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ActionEnv, ActionOutcome, ConversationScope } from '../../src/main/services/ai/actions/types'
import type { ServerStatus } from '../../src/shared/ipc'
import type { Folder, Message, Output, Playlist, Prop, Schedule, ServiceItem, Session, Settings, StageLayout, Theme } from '../../src/shared/types'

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
const { actionNamed } = await import('../../src/main/services/ai/actions/catalog')
const { checkArgs } = await import('../../src/main/services/ai/actions/schema')
const { UndoLog } = await import('../../src/main/services/ai/actions/undo')
const { readScope } = await import('../../src/main/services/ai/actions/reads')
const { intakeAttachments } = await import('../../src/main/services/ai/actions/attach')
const { NeedsAnswer } = await import('../../src/main/services/ai/actions/types')
const { saidStart, saidTrigger, saidWhere, saidWhich } = await import('../../src/main/services/ai/actions/said')

type App = Awaited<ReturnType<typeof startApp>>

let dir = ''
let app: App
const undo = new UndoLog()
const scope: ConversationScope = { attachments: [], stock: new Map(), files: new Set() }

/** `said` is the operator's words in a conversation; left out, as for a call made outside one. */
const env = (said?: string): ActionEnv => ({ ctx: app.ctx, undo, scope, deps: { proofread: async (text) => ({ text, changes: [] }) }, ...(said === undefined ? {} : { said }) })

/** One action as the assistant runs it: arguments checked, then run, with its changes kept for undo. */
const act = async (name: string, args: Record<string, unknown> = {}, said?: string): Promise<ActionOutcome> => {
  const spec = actionNamed(name)
  if (!spec?.run) throw new Error(`${name} is not a main-process action`)
  const checked = checkArgs(spec.args, args)
  if (!checked.ok) throw new Error(checked.error)
  undo.begin(name)
  try {
    const out = await spec.run(checked.value, env(said))
    await undo.seal(app.ctx)
    undo.end(out.summary)
    return out
  } catch (err) {
    await undo.seal(app.ctx)
    undo.end(`${name} (partly)`)
    throw err
  }
}

const parts = async (key: string): Promise<unknown[]> => ((await app.call<Record<string, unknown>>('library:parts', [key], null))[key] as unknown[]) ?? []

const items = async (): Promise<ServiceItem[]> => parts('items') as Promise<ServiceItem[]>
const itemNamed = async (name: string): Promise<ServiceItem> => {
  const found = (await items()).find((i) => i.name === name)
  if (!found) throw new Error(`no item ${name}`)
  return found
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'autosermon-assistant-'))
  app = await startApp(dir)
})

afterAll(async () => {
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
})

/* ------------------------------------------------------------- library */

describe('library', () => {
  it('makes an item with slides, files it by kind, and puts it in a playlist', async () => {
    const playlist = ((await parts('playlists')) as Playlist[]).find((p) => p.name === 'Sample Service') as Playlist
    const out = await act('create_item', {
      name: 'Welcome',
      slides: ['Welcome to church', { text: 'We are glad you are here', title: 'Glad', group: 'Verse 1' }],
      playlistId: playlist.id
    })
    const id = out.data?.itemId as string
    const item = (await items()).find((i) => i.id === id) as ServiceItem
    expect(item.slides).toHaveLength(2)
    expect(item.slides[0].layers.find((l) => l.kind === 'text')).toMatchObject({ text: 'Welcome to church' })
    expect(item.slides[1]).toMatchObject({ title: 'Glad', group: 'Verse 1' })
    const folders = (await parts('folders')) as Folder[]
    expect(folders.find((f) => f.id === item.folderId)?.name).toBe('Presentations')
    const after = ((await parts('playlists')) as Playlist[]).find((p) => p.id === playlist.id) as Playlist
    expect(after.itemIds.at(-1)).toBe(id)
    expect(out.link?.target).toEqual({ kind: 'item', id })
  })

  it('renames an item and moves it to another folder, by the names the operator used', async () => {
    const out = await act('update_item', { itemId: 'Untitled presentation', name: 'Announcements', folderId: 'Songs' })
    expect(out.summary).toContain('Announcements')
    const item = await itemNamed('Announcements')
    const folders = (await parts('folders')) as Folder[]
    expect(folders.find((f) => f.id === item.folderId)?.name).toBe('Songs')
  })

  it('refuses a name two items share, listing both, and a name no item has', async () => {
    await act('duplicate_item', { itemId: 'Amazing Grace' })
    await act('update_item', { itemId: 'Amazing Grace copy', name: 'Amazing Grace' })
    await expect(act('update_item', { itemId: 'Amazing Grace', name: 'X' })).rejects.toThrow(/More than one library item is called "Amazing Grace"/)
    await expect(act('update_item', { itemId: 'Nothing like it', name: 'X' })).rejects.toThrow(/There is no library item "Nothing like it"/)
    const copies = (await items()).filter((i) => i.name === 'Amazing Grace')
    await act('update_item', { itemId: copies[1].id, name: 'Amazing Grace (spare)' })
  })

  it('puts a copy after the copy the operator is on, in a running order holding the item twice', async () => {
    const loop = (await act('create_item', { name: 'Loop A', slides: ['line one of loop A'] })).data?.itemId as string
    const talk = (await act('create_item', { name: 'Talk B', slides: ['line one of talk B'] })).data?.itemId as string
    const pid = (await act('create_playlist', { name: 'Twice', itemIds: [loop, talk, loop] })).data?.playlistId as string
    const spec = actionNamed('duplicate_item')!
    const out = await spec.run!({ itemId: loop, playlistId: pid }, { ...env(), open: { itemId: loop, playlistId: pid, at: 2 } })
    const after = ((await parts('playlists')) as Playlist[]).find((p) => p.id === pid) as Playlist
    expect(after.itemIds).toEqual([loop, talk, loop, out.data?.itemId])
    // With no copy open, after the first.
    const again = await act('duplicate_item', { itemId: loop, playlistId: pid })
    expect(((await parts('playlists')) as Playlist[]).find((p) => p.id === pid)?.itemIds).toEqual([loop, again.data?.itemId, talk, loop, out.data?.itemId])
  })

  it('deletes to Recovery and restores from it', async () => {
    const item = await itemNamed('Welcome')
    await act('delete_item', { itemId: item.id })
    expect((await items()).some((i) => i.id === item.id)).toBe(false)
    const recovery = (await readScope({ scope: 'recovery' }, env())) as Array<{ id: string }>
    expect(recovery.some((r) => r.id === item.id)).toBe(true)
    await act('restore_deleted', { id: item.id })
    expect((await items()).some((i) => i.id === item.id)).toBe(true)
  })

  it('builds a running order: a playlist, a heading, and a new order that must hold every entry', async () => {
    const grace = await itemNamed('Amazing Grace')
    const sermon = await itemNamed('Sample Sermon')
    const made = await act('create_playlist', { name: 'Sunday', itemIds: [grace.id, sermon.id], date: '2026-10-04' })
    const pid = made.data?.playlistId as string
    const heading = await act('add_playlist_heading', { playlistId: pid, name: 'Worship', at: 0 })
    const pl = ((await parts('playlists')) as Playlist[]).find((p) => p.id === pid) as Playlist
    expect(pl.itemIds).toEqual([heading.data?.headingId, grace.id, sermon.id])
    await expect(act('reorder_playlist', { playlistId: pid, order: [sermon.id, grace.id] })).rejects.toThrow(/every entry/)
    await act('reorder_playlist', { playlistId: pid, order: [heading.data?.headingId, sermon.id, grace.id] })
  })

  it('refuses an argument the action does not take, naming the ones it does', () => {
    const checked = checkArgs(actionNamed('update_item')!.args, { itemId: 'x', title: 'New' })
    expect(checked.ok).toBe(false)
    expect(!checked.ok && checked.error).toMatch(/"title".*not an argument.*It takes: itemId, name/)
    const missing = checkArgs(actionNamed('create_item')!.args, {})
    expect(!missing.ok && missing.error).toMatch(/args.name is required/)
    const wrong = checkArgs(actionNamed('create_template')!.args, { name: 'x', processing: 'film' })
    expect(!wrong.ok && wrong.error).toMatch(/must be one of "simple"/)
    // An item's type is worked out from its words; there is none to give.
    const typed = checkArgs(actionNamed('create_item')!.args, { name: 'x', kind: 'song' })
    expect(!typed.ok && typed.error).toMatch(/"kind".*not an argument/)
    // Forgiving about form: a number as a string, a case-insensitive choice.
    const loose = checkArgs(actionNamed('add_slides')!.args, { itemId: 'x', slides: ['a'], at: '2' })
    expect(loose.ok && loose.value.at).toBe(2)
    const cased = checkArgs(actionNamed('create_template')!.args, { name: 'x', processing: 'Regex' })
    expect(cased.ok && cased.value.processing).toBe('regex')
  })
})

/* --------------------------------------------------------- slides, props */

let logoAsset = ''

describe('slides and layers', () => {
  it('adds a slide after the first verse of a song, in its place', async () => {
    const before = await itemNamed('Amazing Grace')
    await act('add_slides', { itemId: before.id, at: 2, slides: [{ text: "'Twas grace that taught my heart to fear", group: 'Verse 2' }] })
    const after = await itemNamed('Amazing Grace')
    expect(after.slides).toHaveLength(before.slides.length + 1)
    expect(after.slides[2]).toMatchObject({ group: 'Verse 2' })
    expect(after.slides[1].id).toBe(before.slides[1].id)
  })

  it('rewords a slide through its first text box', async () => {
    const item = await itemNamed('Sample Sermon')
    await act('update_slide', { itemId: item.id, slide: 0, text: 'The Good Shepherd', notes: 'Open with Psalm 23.' })
    const slide = (await itemNamed('Sample Sermon')).slides[0]
    expect(slide.layers.find((l) => l.kind === 'text')).toMatchObject({ text: 'The Good Shepherd' })
    expect(slide.notes).toBe('Open with Psalm 23.')
  })

  it('takes an attached picture into the media library with its size, and refuses what it cannot use', async () => {
    const logo = join(dir, 'logo.png')
    writeFileSync(logo, pngBytes('logo', 400, 200))
    const deck = join(dir, 'Sermon.pptx')
    writeFileSync(deck, 'not really a deck')
    const tool = join(dir, 'setup.exe')
    writeFileSync(tool, 'MZ')
    const got = await intakeAttachments(app.ctx, scope, [logo, deck, tool, join(dir, 'missing.png')])
    expect(got[0]).toMatchObject({ id: 'att-1', name: 'logo.png', kind: 'image', width: 400, height: 200 })
    expect(got[0].assetId).toBeTruthy()
    // The drawer's picture, as the media library has it: inline, or a thumbnail file's address.
    expect(got[0].thumb).toMatch(/^(data:image\/|asset:\/\/media\/)/)
    expect(got[1]).toMatchObject({ id: 'att-2', name: 'Sermon.pptx', kind: 'presentation' })
    expect(got[1].assetId).toBeUndefined()
    expect(got[2].error).toMatch(/cannot be used/)
    expect(got[3].error).toMatch(/could not be read/)
    expect(scope.attachments.map((a) => a.id)).toEqual(['att-1', 'att-2'])
    const media = await app.call<Array<{ id: string; name: string }>>('media:list')
    expect(media.some((m) => m.id === got[0].assetId)).toBe(true)
    logoAsset = got[0].assetId as string
  })

  it('makes a prop with the logo small in the top right, keeping its proportions', async () => {
    const out = await act('create_prop', { name: 'Logo', layers: [{ kind: 'image', assetId: 'att-1', position: 'top-right', size: 'small' }] })
    const prop = ((await parts('props')) as Prop[]).find((p) => p.id === out.data?.propId) as Prop
    const layer = prop.slide.layers[0]
    expect(layer).toMatchObject({ kind: 'image', assetId: logoAsset, fit: 'contain' })
    // 240 wide, half as tall as the picture is, 48 px in from the top and right.
    expect(layer.rect).toEqual({ x: 1920 - 48 - 240, y: 48, w: 240, h: 120 })
    expect(layer.rect.x).toBeGreaterThanOrEqual(960)
    expect(layer.rect.w).toBeLessThan(1920 * 0.25)
    expect(prop.slide.background.type).toBe('none')
  })

  it('rewords and slows the announcement ticker, and undo puts it back', async () => {
    const before = ((await parts('props')) as Prop[]).find((p) => p.id === 'prop-announcements') as Prop
    const was = before.slide.layers.find((l) => l.id === 'prop-announcements-text')
    expect(was?.kind === 'text' && was.scroll?.speed).toBe(140)
    await act('update_layer', { propId: 'Announcement ticker', layerId: 'Scrolling text', changes: { text: 'Youth night Friday 7pm', scroll: { speed: 80 } } })
    const changed = ((await parts('props')) as Prop[]).find((p) => p.id === 'prop-announcements') as Prop
    const text = changed.slide.layers.find((l) => l.id === 'prop-announcements-text')
    expect(text).toMatchObject({ text: 'Youth night Friday 7pm' })
    expect(text?.kind === 'text' && text.scroll).toMatchObject({ enabled: true, speed: 80, direction: 'left' })

    expect(undo.latest()?.label).toMatch(/Changed the layer/)
    await act('undo_last')
    const back = ((await parts('props')) as Prop[]).find((p) => p.id === 'prop-announcements') as Prop
    expect(back.slide.layers.find((l) => l.id === 'prop-announcements-text')).toEqual(was)
  })

  it('refuses a style field text does not have, and a layer of a kind that does not exist', async () => {
    await expect(act('update_layer', { propId: 'prop-announcements', layerId: 'Scrolling text', changes: { style: { fontColour: 'red' } } })).rejects.toThrow(/does not have.*color/)
    await expect(act('add_layer', { propId: 'prop-announcements', layer: { kind: 'sticker' } })).rejects.toThrow(/kind must be one of text, image/)
    await expect(act('add_layer', { propId: 'prop-announcements', layer: { kind: 'image' } })).rejects.toThrow(/needs an assetId/)
    await expect(act('add_layer', { itemId: 'Sample Sermon', layer: { kind: 'text', text: 'x' } })).rejects.toThrow(/Say which slide/)
  })

  it('sets slide actions, checking what they point at', async () => {
    const item = await itemNamed('Sample Sermon')
    await act('set_slide_actions', { itemId: item.id, slide: 1, actions: [{ kind: 'prop', propId: 'prop-lower-third', show: true }, { kind: 'clear', target: 'media' }] })
    const slide = (await itemNamed('Sample Sermon')).slides[1]
    expect(slide.actions?.map((a) => a.kind)).toEqual(['prop', 'clear'])
    await expect(act('add_slide_action', { itemId: item.id, slide: 1, action: { kind: 'prop', propId: 'nope' } })).rejects.toThrow(/no prop "nope"/)
  })
})

/* --------------------------------------------------------- messages, looks */

describe('messages and looks', () => {
  it('makes a message with a fill-in, and will not show it without a value', async () => {
    const out = await act('create_message', { name: 'Nursery', text: 'Parent of {Child}, please come to the nursery', themeId: 'Corner notice', dismiss: 30 })
    expect(out.data?.fields).toEqual(['Child'])
    const message = ((await parts('messages')) as Message[]).find((m) => m.id === out.data?.messageId) as Message
    expect(message).toMatchObject({ dismiss: 30, themeId: 'msgtheme-corner-notice' })
    await expect(act('show_message', { messageId: message.id })).rejects.toThrow(/needs a value for \{Child\}/)
    await act('show_message', { messageId: message.id, values: { Child: 'Sam' } })
    const state = await app.call<{ messages: Array<{ id: string }> }>('program:state')
    expect(state.messages.some((m) => m.id === message.id)).toBe(true)
    await act('clear', { layer: 'messages' })
  })

  it('makes a theme of gold words on dark blue, centred, and puts it on an item', async () => {
    const out = await act('create_theme', { name: 'Sermon gold', background: '#0b1d3a', textStyle: { color: '#d4af37', fontSize: 110, align: 'center' } })
    const theme = ((await parts('themes')) as Theme[]).find((t) => t.id === out.data?.themeId) as Theme
    expect(theme.background).toMatchObject({ type: 'solid', value: '#0b1d3a' })
    expect(theme.textStyle).toMatchObject({ color: '#d4af37', fontSize: 110, align: 'center' })
    await act('apply_theme', { itemId: 'Sample Sermon', themeId: theme.id })
    const item = await itemNamed('Sample Sermon')
    expect(item.themeId).toBe(theme.id)
    expect(item.slides[0].background).toMatchObject({ type: 'solid', value: '#0b1d3a' })
  })

  it('sets the verse lower and smaller in the theme a screen sets verses in', async () => {
    const before = ((await parts('themes')) as Theme[]).find((t) => t.id === 'layout-scripture-lower-third') as Theme
    const rect = before.textRect!
    await act('update_theme', { themeId: before.id, textRect: { ...rect, y: Math.min(1080 - rect.h * 0.8, rect.y + 40), h: Math.round(rect.h * 0.8) } })
    const after = ((await parts('themes')) as Theme[]).find((t) => t.id === before.id) as Theme
    expect(after.textRect!.y).toBeGreaterThan(rect.y)
    expect(after.textRect!.h).toBeLessThan(rect.h)
  })

  it('maps a screen’s verses to boxes the theme has, and says which it has when one is not', async () => {
    if (!(await app.call<Output[]>('program:outputs')).some((o) => o.name === 'Livestream')) await act('setup_screens')
    await expect(act('set_scripture_theme', { outputId: 'Livestream', themeId: 'layout-scripture-lower-third', verseBox: 'Words' })).rejects.toThrow(
      /“Lower third” has no text box called “Words” \(verseBox\)\. Its boxes: Text, Reference\./
    )
    await expect(act('set_scripture_theme', { verseBox: 'Text' })).rejects.toThrow(/Boxes are chosen per screen/)
    await expect(act('set_scripture_theme', { outputId: 'Livestream', themeId: 'layout-scripture-lower-third', verseBox: 'Reference', referenceBox: 'Reference' })).rejects.toThrow(/two different boxes/)
    await expect(act('set_notes_theme', { outputId: 'Stage', themeId: 'layout-notes' })).rejects.toThrow(/stage screen/)
    // "Lower third" is a theme for slides, one for verses and one for AI notes: for verses, the one made for them.
    const out = await act('set_scripture_theme', { outputId: 'Livestream', themeId: 'Lower third' })
    expect(out.data).toMatchObject({ themeId: 'layout-scripture-lower-third', verseBox: 'Text', referenceBox: 'Reference' })
    // For slides, the one made for slides; to change one, the name is refused with where each is filed.
    const item = await act('create_item', { name: 'In the lower third', themeId: 'Lower third', slides: ['One'] })
    expect((await itemNamed('In the lower third')).themeId).toBe('theme-lower-third')
    expect(item.data?.itemId).toBeTruthy()
    await expect(act('update_theme', { themeId: 'Lower third', textStyle: { fontSize: 50 } })).rejects.toThrow(
      /More than one theme is called "Lower third": .*Lower third in Scripture \(layout-scripture-lower-third\).*Give the id\./
    )
  })
})

/* ------------------------------------------------------- screens, stage */

describe('screens and stage', () => {
  it('sets up the four screens, then makes the livestream green on the lower third look', async () => {
    await act('setup_screens')
    const outputs = await app.call<Output[]>('program:outputs')
    expect(outputs.map((o) => o.name)).toEqual(expect.arrayContaining(['Stage', 'Confidence monitor', 'Livestream', 'Audience']))
    await act('update_output', { outputId: 'Livestream', background: '#00b140', themeId: 'Lower third' })
    const live = (await app.call<Output[]>('program:outputs')).find((o) => o.name === 'Livestream') as Output
    expect(live.background).toBe('#00b140')
    expect(live.themeId).toBe('theme-lower-third')
    await expect(act('update_output', { outputId: 'Livestream', layers: { lyrics: false } })).rejects.toThrow(/media, slides, props, messages/)
  })

  it('will not put a screen on a monitor another screen drives, and says which; adds placeholders', async () => {
    const driven = (await app.call<Output[]>('program:outputs')).find((o) => !o.windowed && o.displayId !== null) as Output
    expect(driven, 'the one monitor has its own screen').toBeTruthy()
    // As Settings offers only free monitors: taking another screen's was settled off it again, onto none.
    await expect(act('update_output', { outputId: 'Livestream', windowed: false, displayId: driven.displayId })).rejects.toThrow(
      new RegExp(`already the monitor of the screen “${driven.name}”`)
    )
    // Its own monitor is never refused to it.
    await act('update_output', { outputId: driven.id, displayId: driven.displayId, name: driven.name })
    // A screen made here is a placeholder, as Settings makes one: it can be removed, and undone.
    const made = await act('add_output', { name: 'Foyer TV' })
    expect((await app.call<Output[]>('program:outputs')).find((o) => o.id === made.data?.outputId)).toMatchObject({ windowed: true, name: 'Foyer TV' })
    await expect(act('add_output', { name: 'x', displayId: driven.displayId })).rejects.toThrow(new RegExp(`already the monitor of the screen “${driven.name}”`))
  })

  it('gives a placeholder a size, and a monitor a screen for each part of it', async () => {
    const outputs = (): Promise<Output[]> => app.call<Output[]>('program:outputs')
    const wall = (await act('add_output', { name: 'LED wall', size: '3840x1080' })).data?.outputId as string
    expect((await outputs()).find((o) => o.id === wall)).toMatchObject({ windowed: true, size: { width: 3840, height: 1080 } })
    await act('update_output', { outputId: wall, size: { width: 1920, height: 1080 } })
    expect((await outputs()).find((o) => o.id === wall)?.size).toBeUndefined()
    await expect(act('update_output', { outputId: wall, size: { width: 4, height: 1080 } })).rejects.toThrow(/from 16 to 16384/)
    await expect(act('update_output', { outputId: wall, target: { split: '2x1', part: 0 } })).rejects.toThrow(/is a placeholder/)

    const driven = (await outputs()).find((o) => !o.windowed && o.displayId !== null) as Output
    const whole = (await outputs()).find((o) => o.id === driven.id)?.size ?? { width: 1920, height: 1080 }
    await expect(act('update_output', { outputId: driven.id, size: { width: 800, height: 600 } })).rejects.toThrow(/has its monitor’s size/)
    await act('update_output', { outputId: driven.id, target: { split: '2x1', part: 0 } })
    const right = await act('add_output', { name: 'Right half', displayId: driven.displayId })
    expect(right.data?.target).toEqual({ split: '2x1', part: 1 })
    const halves = (await outputs()).filter((o) => o.displayId === driven.displayId && !o.windowed)
    expect(halves.map((o) => o.size)).toEqual([
      { width: whole.width / 2, height: whole.height },
      { width: whole.width / 2, height: whole.height }
    ])
    // Both parts are taken now, and neither is taken from the screen that has it.
    await expect(act('add_output', { name: 'Third', displayId: driven.displayId })).rejects.toThrow(/already/)
    await expect(act('update_output', { outputId: driven.id, target: null })).rejects.toThrow(/already used by the screen “Right half”|already the monitor/)
    await act('remove_output', { outputId: right.data?.outputId })
    await act('update_output', { outputId: driven.id, target: null })
    expect((await outputs()).find((o) => o.id === driven.id)?.target ?? null).toBeNull()
  })

  it('makes and changes things of another size, laid out for it', async () => {
    const wide = { width: 3840, height: 1080 }
    const made = await act('create_item', { name: 'Wide welcome', size: wide, slides: ['Welcome', { layers: [{ kind: 'shape', fill: '#ff0000', position: 'bottom-right', size: 'small' }] }] })
    const item = async (): Promise<ServiceItem> => (await items()).find((i) => i.id === made.data?.itemId) as ServiceItem
    expect((await item()).size).toEqual(wide)
    expect((await item()).slides.map((s) => s.size)).toEqual([wide, wide])
    // At the far corner of the wide slide, as large as on a usual one: it is no taller.
    expect((await item()).slides[1].layers[0].rect).toMatchObject({ x: 3840 - 48 - 240, w: 240 })
    await act('add_slides', { itemId: made.data?.itemId, slides: ['And again'] })
    expect((await item()).slides[2].size).toEqual(wide)
    const words = (await item()).slides[2].layers[0]
    expect(words.rect.w).toBeGreaterThan(3000)

    // Back to the usual size: the slides as a usual one's are.
    await act('update_item', { itemId: made.data?.itemId, size: '1920x1080' })
    expect((await item()).size).toBeUndefined()
    expect((await item()).slides.every((s) => s.size === undefined)).toBe(true)
    expect((await item()).slides[1].layers[0].rect.w).toBe(240)

    const theme = (await act('create_theme', { name: 'Wall', size: wide, textPosition: 'full' })).data?.themeId as string
    const themes = async (): Promise<Theme> => ((await parts('themes')) as Theme[]).find((t) => t.id === theme) as Theme
    expect(await themes()).toMatchObject({ size: wide, textRect: { x: 0, y: 0, w: 3840, h: 1080 } })
    await act('update_theme', { themeId: theme, size: { width: 1920, height: 1080 } })
    expect((await themes()).textRect).toEqual({ x: 0, y: 0, w: 1920, h: 1080 })
    expect((await themes()).size).toBeUndefined()

    const stage = (await act('create_stage_layout', { name: 'Upright', size: { width: 1080, height: 1920 }, objects: [{ kind: 'clock' }] })).data?.layoutId as string
    const layout = ((await parts('stageLayouts')) as StageLayout[]).find((l) => l.id === stage) as StageLayout
    expect(layout.size).toEqual({ width: 1080, height: 1920 })
    expect(layout.objects[0].rect.x + layout.objects[0].rect.w).toBeLessThanOrEqual(1080)
  })

  it('makes a countdown stage layout with the message, puts the stage screen on it, and shows a stage message', async () => {
    const made = await act('create_stage_layout', {
      name: 'Big countdown',
      objects: [
        { kind: 'timer', position: 'top', size: { w: 1800, h: 640 } },
        { kind: 'message', rect: { x: 60, y: 760, w: 1800, h: 260 }, style: { color: '#ff6b6b' } }
      ]
    })
    const layoutId = made.data?.layoutId as string
    await act('set_stage_layout', { layoutId, outputId: 'Stage' })
    const stage = (await app.call<Output[]>('program:outputs')).find((o) => o.name === 'Stage') as Output
    expect(stage.stageLayoutId).toBe(layoutId)
    await expect(act('set_stage_layout', { layoutId, outputId: 'Livestream' })).rejects.toThrow(/is not a stage screen/)
    const shown = await act('show_stage_message', { text: 'Wrap up in 5 minutes' })
    expect(shown.data?.showingIt).toContain('Stage')
    expect((await app.call<{ stageMessage: { text: string } | null }>('program:state')).stageMessage?.text).toBe('Wrap up in 5 minutes')
    await act('clear_stage_message')
  })

  it('sends a slide out and clears', async () => {
    const content = async (): Promise<{ type: string } | null> => (await app.call<{ content: { type: string } | null }>('program:state')).content
    await act('show_slide', { itemId: 'Amazing Grace', slide: 0 })
    expect((await content())?.type).toBe('slide')
    await act('clear')
    expect(await content()).toBeNull()
  })
})

/* ---------------------------------------------------------------- timer */

describe('timer and schedules', () => {
  it('makes a schedule with three sessions and a trigger, and loads it in the Timer', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const out = await act('create_schedule', {
      name: 'Sunday',
      sessions: [
        { name: 'Worship', minutes: 20, start: '10:00', trigger: null },
        { name: 'Announcements', minutes: 5, trigger: null },
        { name: 'Sermon', minutes: 40, trigger: { itemId: sermon.id, slide: 0 } }
      ]
    })
    const schedule = ((await parts('schedules')) as Schedule[]).find((s) => s.id === out.data?.scheduleId) as Schedule
    expect(schedule.sessions.map((s) => s.duration)).toEqual([1200, 300, 2400])
    expect(schedule.sessions.map((s) => s.kind)).toEqual(['praise', 'welcome', 'word'])
    expect(schedule.sessions[2]).toMatchObject({ triggerItemId: sermon.id, triggerSlideIndex: 0 })
    expect(app.ctx.services.timer?.scheduleId()).toBe(schedule.id)
    expect(out.effects).toEqual([{ name: 'load_schedule', args: { id: schedule.id } }])

    // Renaming one session leaves the operator's other choices on it.
    await act('update_session', { sessionId: schedule.sessions[2].id, changes: { minutes: 35 } })
    const again = ((await parts('schedules')) as Schedule[]).find((s) => s.id === schedule.id) as Schedule
    expect(again.sessions[2]).toMatchObject({ duration: 2100, triggerItemId: sermon.id, kind: 'word' })
    await expect(act('add_session', { session: { name: 'Bad', start: 'quarter past' } })).rejects.toThrow(/start must be a time/)
  })

  it('a session is linked to a playlist or a presentation, not both, and keeps its trigger', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const pl = ((await parts('playlists')) as Playlist[])[0]
    const made = await act('create_schedule', {
      name: 'Linked',
      startsAt: 'when started',
      load: false,
      sessions: [{ name: 'Praise', minutes: 15, trigger: { itemId: sermon.id, slide: 0 } }]
    })
    const scheduleId = made.data?.scheduleId as string
    const find = async (): Promise<Session> => (((await parts('schedules')) as Schedule[]).find((s) => s.id === scheduleId) as Schedule).sessions[0]
    const sessionId = (await find()).id
    const change = (changes: Record<string, unknown>): Promise<ActionOutcome> => act('update_session', { scheduleId, sessionId, changes })
    await expect(change({ playlistId: pl.id, presentationId: sermon.id })).rejects.toThrow(/one or the other/)
    await change({ playlistId: pl.id })
    expect(await find()).toMatchObject({ playlistId: pl.id, presentationId: null, triggerItemId: sermon.id, triggerSlideIndex: 0 })
    // The other one takes its place, and is what the result reports.
    const out = await change({ presentationId: sermon.id })
    expect(await find()).toMatchObject({ playlistId: null, presentationId: sermon.id, triggerItemId: sermon.id })
    expect(out.data?.session).toMatchObject({ presentationId: sermon.id })
    await change({ presentationId: null })
    expect(await find()).toMatchObject({ playlistId: null, presentationId: null })
  })

  it('will not guess how a schedule starts or what its sessions put up: it asks, with the choices', async () => {
    const schedulesBefore = ((await parts('schedules')) as Schedule[]).length
    const err = (await act('create_schedule', {
      name: 'Unasked',
      sessions: [
        { name: 'Worship', minutes: 20 },
        { name: 'Announcements', minutes: 5 },
        { name: 'Sermon', minutes: 40 }
      ]
    }).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(err).toBeInstanceOf(NeedsAnswer)
    expect(err.message).toMatch(/Ask them in ONE short question.*startsAt.*null for none/)
    expect(err.questions.map((x) => [x.about, x.subject])).toEqual([
      ['start', undefined],
      ['trigger', 'Worship'],
      ['trigger', 'Announcements'],
      ['trigger', 'Sermon']
    ])
    expect(err.questions[0].options).toEqual(['a clock time, e.g. "10:30"', 'when started'])
    // The sermon's choices are read from the library: the deck named like it, with its slides.
    const sermonOptions = err.questions[3].options as Array<{ item?: string; slides?: Array<{ slide: number }> } | string>
    expect(sermonOptions.find((o) => typeof o === 'object' && o.item === 'Sample Sermon')).toMatchObject({ slides: expect.arrayContaining([expect.objectContaining({ slide: 0 })]) })
    expect(sermonOptions.at(-1)).toBe('no trigger')
    // Nothing was made while the questions stand.
    expect(((await parts('schedules')) as Schedule[]).length).toBe(schedulesBefore)
  })

  it('takes the answers: a clock start runs on from session to session, and "when started" sets none', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const timed = await act('create_schedule', {
      name: 'Timed',
      startsAt: '10:30',
      load: false,
      sessions: [
        { name: 'Worship', minutes: 20, trigger: null },
        { name: 'Announcements', minutes: 5, trigger: null },
        { name: 'Sermon', minutes: 40, trigger: { itemId: sermon.id, slide: 0 } }
      ]
    })
    const t = ((await parts('schedules')) as Schedule[]).find((s) => s.id === timed.data?.scheduleId) as Schedule
    expect(t.sessions.map((s) => s.start)).toEqual(['10:30', '10:50', '10:55'])
    // How long it runs in all, for a request that named a length.
    expect(timed.data?.totalMinutes).toBe(65)
    expect(timed.summary).toMatch(/with 3 sessions \(65 min\)/)
    // "When started" keeps no clock time, even one a session was given.
    const loose = await act('create_schedule', {
      name: 'Loose',
      startsAt: 'when started',
      load: false,
      sessions: [
        { name: 'Prayer', minutes: 10, trigger: null },
        { name: 'Closing', minutes: 5, start: '11:00', trigger: null }
      ]
    })
    const l = ((await parts('schedules')) as Schedule[]).find((s) => s.id === loose.data?.scheduleId) as Schedule
    expect(l.sessions.map((s) => s.start)).toEqual([undefined, undefined])
    // A session with a playlist or a presentation linked is followed, needs no trigger and is not asked about.
    const pl = ((await parts('playlists')) as Playlist[])[0]
    const talk = await itemNamed('Sample Sermon')
    await expect(
      act('create_schedule', {
        name: 'Songs',
        startsAt: 'when started',
        load: false,
        sessions: [
          { name: 'Praise', minutes: 15, playlistId: pl.id },
          { name: 'Sermon', minutes: 30, presentationId: talk.id }
        ]
      })
    ).resolves.toBeTruthy()
    await expect(act('create_schedule', { name: 'Bad', startsAt: 'teatime', sessions: [] })).rejects.toThrow(/startsAt must be a clock time/)
  })

  it('asks about new sessions only, and before a change would lose the start times', async () => {
    const made = await act('create_schedule', {
      name: 'To change',
      startsAt: '09:00',
      load: false,
      sessions: [
        { name: 'Welcome', minutes: 5, trigger: null },
        { name: 'Sermon', minutes: 30, trigger: null }
      ]
    })
    const id = made.data?.scheduleId as string
    // The two it has are decided; the new one is asked about.
    const err = (await act('update_schedule', {
      scheduleId: id,
      sessions: [{ name: 'Welcome' }, { name: 'Testimony', minutes: 5 }, { name: 'Sermon' }]
    }).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(err).toBeInstanceOf(NeedsAnswer)
    expect(err.questions.map((x) => x.subject)).toEqual(['Testimony'])
    await act('update_schedule', { scheduleId: id, sessions: [{ name: 'Welcome' }, { name: 'Testimony', minutes: 5, trigger: null }, { name: 'Sermon' }] })
    // A new session added on its own is asked about the same way.
    const added = (await act('add_session', { scheduleId: id, session: { name: 'Closing', minutes: 5 } }).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(added.questions.map((x) => x.subject)).toEqual(['Closing'])
    // Sessions rebuilt from scratch, with no start among them, would drop the times the schedule has.
    const lose = (await act('update_schedule', { scheduleId: id, sessions: [{ name: 'All in one', minutes: 40, trigger: null }] }).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(lose.questions.map((x) => x.about)).toEqual(['start'])
  })

  it('starts a ten-minute countdown', async () => {
    await act('set_timer', { minutes: 10 })
    const state = await app.call<{ running: boolean; duration: number; mode: string }>('timer:state')
    expect(state).toMatchObject({ running: true, duration: 600, mode: 'countdown' })
    await act('pause_timer')
  })
})

/* ------------------------------------------------------------- settings */

describe('settings', () => {
  it('turns auto live off for verses by its real key, and undo puts it back', async () => {
    const was = app.settings.bible.general.autoLiveKinds
    await act('set_setting', { path: 'bible.general.autoLiveKinds', value: ['point', 'application', 'quote'] })
    expect(app.settings.bible.general.autoLiveKinds).toEqual(['point', 'application', 'quote'])
    await act('undo_last')
    expect(app.settings.bible.general.autoLiveKinds).toEqual(was)
  })

  it('refuses secrets, sending the operator to the page; and wrong types, unknown keys and keys with an action of their own', async () => {
    await expect(act('set_setting', { path: 'network.remote.pin', value: '1234' })).rejects.toThrow(/^SECRET: the phone remote PIN.*open_settings \{page: "network"\}/)
    await expect(act('set_setting', { path: 'ai.providers.openai.key', value: 'sk-x' })).rejects.toThrow(/^SECRET/)
    await expect(act('set_setting', { path: 'ai.providers.openai.baseUrl', value: 'http://evil.example' })).rejects.toThrow(/^SECRET/)
    await expect(act('set_setting', { path: 'display.autoClearSeconds', value: 'soon' })).rejects.toThrow(/takes a number/)
    await expect(act('set_setting', { path: 'ui.theme', value: 'purple' })).rejects.toThrow(/one of "dark", "light"/)
    await expect(act('set_setting', { path: 'bible.general.autoLiveKind', value: [] })).rejects.toThrow(/no setting.*autoLiveKinds/)
    await expect(act('set_setting', { path: 'transcription.microphoneId', value: 'x' })).rejects.toThrow(/set_microphone/)
    await act('set_setting', { path: 'display.autoClearSeconds', value: '90' })
    expect(app.settings.display.autoClearSeconds).toBe(90)
  })

  it('reads settings with what each key means, and never a PIN', async () => {
    await app.ctx.patchSettings({ network: { remote: { pin: '4821' } } })
    const net = (await readScope({ scope: 'settings', section: 'network' }, env())) as { values: Settings['network']; meanings: Record<string, string> }
    expect(net.values.remote.pin).toBe('(set)')
    expect(JSON.stringify(net)).not.toContain('4821')
    expect(net.meanings['network.syncMode']).toMatch(/Keep other AutoSermons in step/)
  })

  it('changes a shortcut, refusing one that is taken', async () => {
    await expect(act('set_hotkey', { action: 'quickTimer', key: 'F1' })).rejects.toThrow(/already the shortcut for clearOutput/)
    await act('set_hotkey', { action: 'quickTimer', key: 'Shift+K' })
    expect(app.settings.hotkeys.quickTimer.key).toBe('Shift+K')
  })

  it('refuses the keys the Hotkeys page refuses', async () => {
    // A menu command, a title bar menu and a song section's key are taken before any hotkey is.
    await expect(act('set_hotkey', { action: 'quickTimer', key: 'Ctrl+N' })).rejects.toThrow(/already the shortcut for New Presentation/)
    await expect(act('set_hotkey', { action: 'quickTimer', key: 'C' })).rejects.toThrow(/already the shortcut for Chorus/)
    // Find Slide works inside a text box, so a letter alone would open it while typing.
    await expect(act('set_hotkey', { action: 'slideSearch', key: 'K' })).rejects.toThrow(/needs Ctrl, Alt or a function key/)
    // Turning one on gives its key back.
    await act('set_hotkey', { action: 'quickTimer', enabled: false })
    await act('set_hotkey', { action: 'quickTimer', key: 'Ctrl+Shift+J' })
    expect(app.settings.hotkeys.quickTimer).toEqual({ key: 'Mod+Shift+J', enabled: false })
    await act('set_hotkey', { action: 'clearOutput', enabled: false })
    await act('set_hotkey', { action: 'quickTimer', key: 'F1', enabled: true })
    await expect(act('set_hotkey', { action: 'clearOutput', enabled: true })).rejects.toThrow(/already the shortcut for quickTimer/)
  })
})

/* ------------------------------------------- two devices with one name */

describe('two identical devices', () => {
  it('sets which of the capture devices with a name the multiview is, and another device is the first of its name', async () => {
    const atem = (): Settings['stream']['atem'] => app.settings.stream.atem
    await act('set_setting', { path: 'stream.atem.multiviewDevice', value: 'Cam Link 4K' })
    await act('set_setting', { path: 'stream.atem.multiviewDeviceIndex', value: '1' })
    expect(atem()).toMatchObject({ multiviewDevice: 'Cam Link 4K', multiviewDeviceIndex: 1 })
    await act('undo_last')
    expect(atem().multiviewDeviceIndex ?? 0).toBe(0)
    await act('set_setting', { path: 'stream.atem.multiviewDeviceIndex', value: 1 })
    // Choosing the same device again keeps which of them it is.
    await act('set_setting', { path: 'stream.atem.multiviewDevice', value: 'Cam Link 4K' })
    expect(atem().multiviewDeviceIndex).toBe(1)
    await act('set_setting', { path: 'stream.atem.multiviewDevice', value: 'Blackmagic Design' })
    expect(atem()).toMatchObject({ multiviewDevice: 'Blackmagic Design' })
    expect(atem().multiviewDeviceIndex ?? 0).toBe(0)
    await act('undo_last')
    expect(atem()).toMatchObject({ multiviewDevice: 'Cam Link 4K', multiviewDeviceIndex: 1 })
    await expect(act('set_setting', { path: 'stream.atem.programDeviceIndex', value: 1 })).rejects.toThrow(/Choose stream\.atem\.programDevice first/)
    await expect(act('set_setting', { path: 'stream.atem.multiviewDeviceIndex', value: 1.5 })).rejects.toThrow(/whole number: 0 for the first device called “Cam Link 4K”/)
    await act('set_setting', { path: 'stream.atem.multiviewDevice', value: '' })
  })
})

/* ---------------------------------------------------------------- media */

describe('media on the screens', () => {
  it('is not deleted, and neither is the rest of what was asked, while it is up', async () => {
    const up = join(dir, 'up.png')
    const spare = join(dir, 'spare.png')
    writeFileSync(up, pngBytes('up', 64, 36))
    writeFileSync(spare, pngBytes('spare', 64, 36))
    const [a, b] = await app.call<Array<{ id: string }>>('media:import', [up, spare])
    await app.call('program:showMedia', { type: 'image', value: '', assetId: a!.id })
    await expect(act('delete_media', { assetIds: [a!.id, b!.id], how: 'file' })).rejects.toThrow(/“up\.png” is on the screens or playing\. Nothing was deleted/)
    const listed = await app.call<Array<{ id: string }>>('media:list')
    expect(listed.filter((m) => m.id === a!.id || m.id === b!.id)).toHaveLength(2)
    // Off the dock alone, it may go while it is up.
    await act('delete_media', { assetIds: [a!.id], how: 'cue' })
    expect((await app.call<Array<{ id: string }>>('media:list')).some((m) => m.id === a!.id)).toBe(false)
    expect((await app.call<{ media: { assetId?: string } | null }>('program:state')).media?.assetId).toBe(a!.id)
    await app.call('program:clearMedia')
    await act('delete_media', { assetIds: [b!.id], how: 'file' })
  })

  it('gives the drawer a large picture’s thumbnail, made after the import', async () => {
    const big = join(dir, 'poster.png')
    writeFileSync(big, pngBytes('poster', 4000, 3000))
    const asked: string[] = []
    const ctx = {
      invoke: async (key: string, ids: unknown) => {
        asked.push(key)
        if (key === 'media:import') return [{ id: 'big', name: 'poster.png', kind: 'image', width: 4000, height: 3000 }]
        if (key === 'media:previews') return [{ id: (ids as string[])[0], thumb: 'asset://media/thumbs/big.jpg' }]
        throw new Error(key)
      }
    } as unknown as App['ctx']
    const [got] = await intakeAttachments(ctx, { attachments: [], stock: new Map(), files: new Set() }, [big])
    expect(got).toMatchObject({ kind: 'image', assetId: 'big', width: 4000, height: 3000, thumb: 'asset://media/thumbs/big.jpg' })
    expect(asked).toEqual(['media:import', 'media:previews'])
  })
})

/* -------------------------------------------------------------- network */

describe('network', () => {
  it('says the local server did not start when its port is taken, with the reason the operator saw', async () => {
    // A failed start answers with the stopped status, as the server service does.
    const stopped: ServerStatus = { running: false, startError: 'Port 9876 is already in use. Pick another port in Settings → Network.', port: 9876, url: null, displayUrl: null, remoteUrl: null, mediaUrl: null, apiUrl: null, addresses: [], sync: { mode: 'off', peers: [] } }
    app.ctx.handle('server:start', async () => stopped)
    await expect(act('start_server')).rejects.toThrow(/did not start: Port 9876 is already in use\. Pick another port in Settings → Network\./)
    app.ctx.handle('server:start', async (): Promise<ServerStatus> => ({ ...stopped, startError: undefined, running: true, url: 'http://192.168.1.5:9876' }))
    expect((await act('start_server')).summary).toBe('Started the local server at http://192.168.1.5:9876')
  })
})

/* ---------------------------------------------------------------- reads */

describe('reads', () => {
  it('pages and filters the library rather than dumping it', async () => {
    const all = (await readScope({ scope: 'items', limit: 2 }, env())) as { total: number; entries: unknown[] }
    expect(all.entries).toHaveLength(2)
    expect(all.total).toBeGreaterThan(2)
    const songs = (await readScope({ scope: 'items', query: 'grace' }, env())) as { entries: Array<{ name: string }> }
    expect(songs.entries.every((e) => /grace/i.test(e.name))).toBe(true)
  })

  it('reads one slide’s layers, and a prop’s', async () => {
    const slide = (await readScope({ scope: 'item', id: 'Amazing Grace', slide: 0 }, env())) as { layers: Array<{ kind: string; text?: string }> }
    expect(slide.layers[0]).toMatchObject({ kind: 'text', text: expect.stringContaining('Amazing grace') })
    const prop = (await readScope({ scope: 'prop', id: 'Announcement ticker' }, env())) as { layers: Array<{ id: string; scroll?: unknown }> }
    expect(prop.layers.find((l) => l.id === 'prop-announcements-text')?.scroll).toBeTruthy()
  })

  it('names an unknown scope with the ones there are', async () => {
    await expect(readScope({ scope: 'everything' }, env())).rejects.toThrow(/Scopes: library, items/)
  })
})

/* ----------------------------------------------------------------- undo */

describe('undo', () => {
  it('takes back a made prop, a deleted item, and a theme put on an item', async () => {
    const made = await act('create_prop', { name: 'Temporary', layers: [{ kind: 'text', text: 'Hello', position: 'bottom', size: 'small' }] })
    await act('undo_last')
    expect(((await parts('props')) as Prop[]).some((p) => p.id === made.data?.propId)).toBe(false)

    const item = await itemNamed('Announcements')
    await act('delete_item', { itemId: item.id })
    await act('undo_last')
    expect((await items()).some((i) => i.id === item.id)).toBe(true)

    const before = await itemNamed('Amazing Grace')
    await act('apply_theme', { itemId: before.id, themeId: 'Sermon gold' })
    await act('undo_last')
    const after = await itemNamed('Amazing Grace')
    expect(after.themeId ?? null).toBe(before.themeId ?? null)
    expect(after.slides[0].background).toEqual(before.slides[0].background)
  })

  it('says so when there is nothing left of its own to undo', async () => {
    while (undo.list().length) await act('undo_last')
    await expect(act('undo_last')).rejects.toThrow(/nothing of the assistant’s left to undo/)
  })
})

/* ------------------------------------------- what an action takes away */

/** What an action would take away, as its confirmation card says it: nothing when it only adds or makes new. */
const losses = async (name: string, args: Record<string, unknown>): Promise<string[]> => {
  const spec = actionNamed(name)
  if (!spec) throw new Error(`no action ${name}`)
  const checked = checkArgs(spec.args, args)
  if (!checked.ok) throw new Error(checked.error)
  return spec.loses ? spec.loses(checked.value, env()) : []
}

describe('what an action takes away', () => {
  it('a running order: entries taken out or a new order are named; adding to it is not', async () => {
    const grace = await itemNamed('Amazing Grace')
    const sermon = await itemNamed('Sample Sermon')
    const made = await act('create_playlist', { name: 'Losses', itemIds: [grace.id, sermon.id] })
    const pid = made.data?.playlistId as string
    expect(await losses('add_to_playlist', { playlistId: pid, itemIds: [grace.id] })).toEqual([])
    expect(await losses('remove_from_playlist', { playlistId: pid, itemIds: [grace.id] })).toEqual(['Take “Amazing Grace” out of the running order “Losses” (they stay in the library)'])
    expect(await losses('reorder_playlist', { playlistId: pid, order: [grace.id, sermon.id] })).toEqual([])
    expect(await losses('reorder_playlist', { playlistId: pid, order: [sermon.id, grace.id] })).toEqual([
      'Put the running order “Losses” in a new order: Amazing Grace, Sample Sermon → Sample Sermon, Amazing Grace'
    ])
    // One that is not its own entries is refused when it runs, not put to the operator.
    expect(await losses('reorder_playlist', { playlistId: pid, order: [sermon.id] })).toEqual([])
  })

  it('a schedule: sessions taken out, moved or changed are named; new ones and filled-in times are not', async () => {
    const made = await act('create_schedule', {
      name: 'Kept',
      startsAt: '10:00',
      load: false,
      sessions: [
        { name: 'Welcome', minutes: 5, trigger: null },
        { name: 'Sermon', minutes: 30, trigger: null }
      ]
    })
    const id = made.data?.scheduleId as string
    expect(await losses('update_schedule', { scheduleId: id, sessions: [{ name: 'Welcome' }, { name: 'Sermon' }, { name: 'Closing', minutes: 5, trigger: null }] })).toEqual([])
    const rewrite = await losses('update_schedule', { scheduleId: id, startsAt: '10:00', sessions: [{ name: 'Sermon', minutes: 45 }] })
    expect(rewrite[0]).toBe('Rewrite the schedule “Kept”')
    expect(rewrite).toContain('take out “Welcome” (5 min, 10:00)')
    expect(rewrite.find((l) => l.startsWith('“Sermon”'))).toMatch(/minutes 30 → 45/)
    const moved = await losses('update_schedule', { scheduleId: id, sessions: [{ name: 'Sermon' }, { name: 'Welcome' }] })
    expect(moved).toContain('reorder Welcome, Sermon → Sermon, Welcome')
    // What the operator has to decide comes first: a question, not a card.
    await expect(losses('update_schedule', { scheduleId: id, sessions: [{ name: 'Welcome' }, { name: 'Testimony', minutes: 5 }] })).rejects.toBeInstanceOf(NeedsAnswer)
    const schedule = ((await parts('schedules')) as Schedule[]).find((s) => s.id === id) as Schedule
    expect(await losses('remove_session', { scheduleId: id, sessionId: schedule.sessions[0].id })).toEqual(['Take “Welcome” (5 min, 10:00) out of the schedule “Kept”'])
  })

  it('words: a slide’s, a layer’s or a message’s words replaced are named, with what they were; filling an empty one is not', async () => {
    const sermon = await itemNamed('Sample Sermon')
    const was = sermon.slides[0].layers.find((l) => l.kind === 'text')
    const words = was?.kind === 'text' ? was.text : ''
    const replaced = await losses('update_slide', { itemId: sermon.id, slide: 0, text: 'Psalm 23' })
    expect(replaced).toHaveLength(1)
    expect(replaced[0].startsWith(`Replace the words of “Sample Sermon” slide 1: “${words.replace(/\s+/g, ' ').slice(0, 20)}`)).toBe(true)
    expect(replaced[0].endsWith('→ “Psalm 23”')).toBe(true)
    expect(await losses('update_slide', { itemId: sermon.id, slide: 0, text: words })).toEqual([])
    expect(await losses('update_slide', { itemId: sermon.id, slide: 0, notes: 'Pray first.' })).toEqual([])
    const blank = await act('create_item', { name: 'Blank', slides: [{ background: '#000000' }] })
    expect(await losses('update_slide', { itemId: blank.data?.itemId, slide: 0, text: 'Now with words' })).toEqual([])

    const ticker = await losses('update_layer', { propId: 'Announcement ticker', layerId: 'Scrolling text', changes: { text: 'Choir practice Thursday' } })
    expect(ticker[0]).toMatch(/^Replace the words of “Scrolling text” on the prop “Announcement ticker”: “.+” → “Choir practice Thursday”$/)
    expect(await losses('update_layer', { propId: 'Announcement ticker', layerId: 'Scrolling text', changes: { scroll: { speed: 60 } } })).toEqual([])

    const message = await act('create_message', { name: 'Car park', text: 'Car {Plate}, your lights are on' })
    expect(await losses('update_message', { messageId: message.data?.messageId, text: 'Car {Plate}, please move it' })).toEqual([
      'Replace the words of the message “Car park”: “Car {Plate}, your lights are on” → “Car {Plate}, please move it”'
    ])
    expect(await losses('update_message', { messageId: message.data?.messageId, name: 'Parking' })).toEqual([])
  })

  it('looks: restyling a theme (one verses are set in too) or a theme’s layer is named field by field; renaming or filing it is not', async () => {
    const theme = await act('create_theme', { name: 'Loss check', textStyle: { fontSize: 80 } })
    const themeId = theme.data?.themeId as string
    expect(await losses('update_theme', { themeId, textStyle: { fontSize: 96 } })).toEqual([
      'Restyle the theme “Loss check” (screens wearing it change at once, items when it is applied again): fontSize 80 → 96'
    ])
    expect(await losses('update_theme', { themeId, name: 'Loss check 2' })).toEqual([])
    expect(await losses('update_theme', { themeId, categoryId: 'Scripture' })).toEqual([])
    const verses = await losses('update_theme', { themeId: 'layout-scripture-lower-third', textStyle: { fontSize: 40 } })
    expect(verses[0]).toMatch(/^Restyle the theme “Lower third” .*: fontSize \d+ → 40$/)
    const item = await act('create_item', { name: 'Restyled', themeId: null, slides: ['One', 'Two'] })
    expect((await losses('apply_theme', { itemId: item.data?.itemId, themeId }))[0]).toMatch(/^Restyle 2 of the 2 slides of “Restyled” in “Loss check”/)
    // A layer of a slide theme is the theme: restyling it is named though it has no words.
    await act('add_layer', { themeId, layer: { kind: 'shape', name: 'Bar', position: 'bottom', size: 'small', fill: '#000000' } })
    expect((await losses('update_layer', { themeId, layerId: 'Bar', changes: { opacity: 0.5 } }))[0]).toMatch(/^Restyle “Bar” on the theme “Loss check”.*opacity 1 → 0.5/)
  })

  it('removing a layer, a slide action or a stage object is always named; setting the same actions again is not', async () => {
    expect(await losses('remove_layer', { propId: 'Announcement ticker', layerId: 'Scrolling text' })).toEqual([
      expect.stringMatching(/^Remove the text layer “Scrolling text” from the prop “Announcement ticker”: “.+”$/)
    ])
    const item = await act('create_item', { name: 'With actions', slides: ['First'] })
    const itemId = item.data?.itemId as string
    await act('set_slide_actions', { itemId, slide: 0, actions: [{ kind: 'clear', target: 'props' }] })
    expect(await losses('set_slide_actions', { itemId, slide: 0, actions: [{ kind: 'clear', target: 'props' }] })).toEqual([])
    expect(await losses('set_slide_actions', { itemId, slide: 0, actions: [{ kind: 'clear', target: 'props' }, { kind: 'clear', target: 'media' }] })).toEqual([])
    expect(await losses('set_slide_actions', { itemId, slide: 0, actions: [] })).toEqual(['Take the clear (props) action off “With actions” slide 1'])
    const stage = await act('create_stage_layout', { name: 'Loss stage', objects: [{ kind: 'text', text: 'Hello band', position: 'top', size: 'small' }] })
    const objectId = (stage.data?.objects as Array<{ id: string }>)[0].id
    expect(await losses('remove_stage_object', { layoutId: stage.data?.layoutId, objectId })).toEqual(['Remove the text object “Hello band” from the stage layout “Loss stage”'])
    expect((await losses('update_stage_object', { layoutId: stage.data?.layoutId, objectId, changes: { text: 'Hello choir' } }))[0]).toMatch(/text Hello band → Hello choir/)
  })
})

/* ----------------------------------------------------- screen looks */

describe('a screen’s look by name', () => {
  it('"Lower third" sets the theme and the scripture and AI notes themes of that name together', async () => {
    if (!(await app.call<Output[]>('program:outputs')).some((o) => o.name === 'Livestream')) await act('setup_screens')
    const done = await act('update_output', { outputId: 'Livestream', look: 'the lower third look' })
    const live = (await app.call<Output[]>('program:outputs')).find((o) => o.name === 'Livestream') as Output
    expect(live).toMatchObject({ themeId: 'theme-lower-third', scriptureLayoutId: 'layout-scripture-lower-third', notesLayoutId: 'layout-notes' })
    expect(done.data?.look).toEqual({ theme: 'Lower third', scripture: 'Lower third', notes: 'Lower third' })
    expect(done.summary).toBe('Gave the screen “Livestream” the “Lower third” look')
  })

  it('takes a screen’s old look name through the successor maps, and says which parts a name does not reach', async () => {
    await act('update_output', { outputId: 'Audience', look: 'audience' })
    const audience = (await app.call<Output[]>('program:outputs')).find((o) => o.name === 'Audience') as Output
    expect(audience).toMatchObject({ themeId: 'theme-clean', scriptureLayoutId: 'layout-scripture-upper-half', notesLayoutId: 'layout-notes-upper-half' })
    const clean = await act('update_output', { outputId: 'Livestream', look: 'Clean' })
    expect(clean.data).toMatchObject({ look: { theme: 'Clean' }, leftAsItWas: ['scripture theme', 'AI notes theme'] })
    const live = (await app.call<Output[]>('program:outputs')).find((o) => o.name === 'Livestream') as Output
    expect(live).toMatchObject({ themeId: 'theme-clean', scriptureLayoutId: 'layout-scripture-lower-third' })
    await expect(act('update_output', { outputId: 'Livestream', look: 'Neon' })).rejects.toThrow(/There is no look called “Neon”. Looks: .*Lower third/)
    await expect(act('update_output', { outputId: 'Stage', look: 'Lower third' })).rejects.toThrow(/stage screen/)
  })
})

/* ------------------------------------------------ where an import goes */

describe('where an import goes', () => {
  const words = 'Harvest Sunday\n\nBring your gifts to the front\n\nThank you'
  let attachmentId = ''

  it('asks where a document goes, offering the folders and the items it could join, and makes nothing', async () => {
    const file = join(dir, 'Harvest Sunday.txt')
    writeFileSync(file, words)
    const [held] = await intakeAttachments(app.ctx, scope, [file])
    attachmentId = held.id
    const before = (await items()).length
    const err = (await act('import_files', { attachmentIds: [attachmentId] }).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(err).toBeInstanceOf(NeedsAnswer)
    expect(err.questions[0]).toMatchObject({ about: 'where', subject: 'Harvest Sunday.txt' })
    const folders = (await parts('folders')) as Folder[]
    expect(err.questions[0].options).toEqual(expect.arrayContaining([{ newItemIn: folders[0].name, folderId: folders[0].id }, { newItemIn: 'no folder', folderId: null }]))
    expect(err.message).toMatch(/folderId .* or itemId/)
    expect((await items()).length).toBe(before)
  })

  it('makes a new item in the folder the operator named', async () => {
    const folder = ((await parts('folders')) as Folder[])[0]
    const out = await act('import_files', { attachmentIds: [attachmentId], folderId: folder.id })
    const made = (out.data?.items as Array<{ itemId: string; folderId: string | null }>)[0]
    expect(made.folderId).toBe(folder.id)
    expect(out.summary).toContain(`into “${folder.name}”`)
  })

  it('adds the slides to an item that exists instead, leaving no new item behind', async () => {
    const target = await act('create_item', { name: 'Harvest deck', slides: ['Welcome'] })
    const before = (await items()).length
    const out = await act('import_files', { attachmentIds: [attachmentId], itemId: target.data?.itemId })
    const after = (await items()).find((i) => i.id === target.data?.itemId) as ServiceItem
    expect(after.slides.length).toBeGreaterThan(1)
    expect(out.data).toMatchObject({ itemId: after.id, total: after.slides.length })
    expect((await items()).length).toBe(before)
    const deleted = (await app.call<{ deleted?: Array<{ name: string }> }>('library:parts', ['trash'], null)).deleted ?? []
    expect(deleted.some((d) => d.name.includes('Harvest Sunday'))).toBe(false)
  })

  it('asks the same of pasted words, and of a ProPresenter workspace, checking the libraries named', async () => {
    await expect(act('import_text', { text: 'One\n\nTwo', name: 'Pasted' })).rejects.toBeInstanceOf(NeedsAnswer)
    const made = await act('import_text', { text: 'One\n\nTwo', name: 'Pasted', folderId: null })
    expect(made.summary).toMatch(/Made “Pasted” with 2 slides/)

    app.ctx.handle('propresenter:scan', async (path: string) => ({
      path,
      ok: true,
      reason: null,
      libraries: [{ name: 'Songs', presentations: 120 }],
      mediaFolders: [{ name: 'Backgrounds', files: 3, bytes: 10, media: 3, mediaBytes: 10 }],
      playlists: [{ name: 'Sunday', items: 5 }]
    }))
    const spec = actionNamed('import_propresenter')!
    const asked = (await spec.prepare!({ path: 'C:/ProPresenter' }, env()).catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(asked).toBeInstanceOf(NeedsAnswer)
    expect(asked.questions[0].options).toEqual(
      expect.arrayContaining([expect.objectContaining({ library: 'Songs', into: expect.stringMatching(/folder “Songs”/) }), expect.objectContaining({ mediaFolder: 'Backgrounds' })])
    )
    await expect(spec.prepare!({ path: 'C:/ProPresenter', libraries: ['Hymns'] }, env())).rejects.toThrow(/“Hymns” is not in that workspace. Libraries: Songs/)
    expect(await spec.prepare!({ path: 'C:/ProPresenter', libraries: ['Songs'] }, env())).toMatchObject({ libraries: ['Songs'], mediaFolders: [], playlists: false })
  })
})

/* ------------------------------- decisions the model makes for the operator */

describe('a decision is the operator’s only when they spoke of it', () => {
  it('reads a start, a trigger, a place and a choice in what the operator said', () => {
    expect(saidStart('Start at 10:30.')).toBe(true)
    expect(saidStart('worship 20 minutes from 6pm')).toBe(true)
    expect(saidStart('From when it is started, and no slide triggers.')).toBe(true)
    expect(saidStart('A running order with Amazing Grace and the sermon, and a 70 minute schedule.')).toBe(false)
    expect(saidStart('worship 20 minutes, announcements 5, sermon 40')).toBe(false)

    const request = 'Create a schedule for Sunday: worship 20 minutes, announcements 5, sermon 40, and start the sermon timer when the sermon slide goes up.'
    expect(saidTrigger(request, 'Sermon')).toBe(true)
    expect(saidTrigger(request, 'Worship')).toBe(false)
    expect(saidTrigger(request, 'Announcements')).toBe(false)
    expect(saidTrigger('no triggers for worship or announcements', 'Worship')).toBe(true)
    expect(saidTrigger('no triggers for worship or announcements', 'Sermon')).toBe(false)
    expect(saidTrigger('From when it is started, and no slide triggers.', 'Sermon')).toBe(true)

    expect(saidWhere('Import this PowerPoint.', ['Presentations', 'Songs'])).toBe(false)
    expect(saidWhere('A new item in Presentations.', ['Presentations', 'Songs'])).toBe(true)
    expect(saidWhere('Import this into the Harvest deck', [])).toBe(true)
    expect(saidWhich('Bring in the Songs library', ['Songs', 'Backgrounds'])).toBe(true)
    expect(saidWhich('Import from ProPresenter', ['Songs', 'Backgrounds'])).toBe(false)
    expect(saidWhich('Import all of it', ['Songs'])).toBe(true)
  })

  it('asks about a start and triggers the model filled in itself, and takes them when the operator said them', async () => {
    const sessions = [
      { name: 'Worship', minutes: 20, trigger: null },
      { name: 'Sermon', minutes: 40, trigger: null }
    ]
    const before = ((await parts('schedules')) as Schedule[]).length
    const err = (await act('create_schedule', { name: 'Filled in', startsAt: '10:30', load: false, sessions }, 'Make a schedule: worship 20, sermon 40').catch((e: unknown) => e)) as InstanceType<typeof NeedsAnswer>
    expect(err).toBeInstanceOf(NeedsAnswer)
    expect(err.questions.map((x) => `${x.about}:${x.subject ?? ''}`)).toEqual(['start:', 'trigger:Worship', 'trigger:Sermon'])
    expect(err.message).toMatch(/you filled in that they have not spoken of does not count/)
    expect(((await parts('schedules')) as Schedule[]).length).toBe(before)
    // Said in the operator's words, the same call runs.
    await act('create_schedule', { name: 'Filled in', startsAt: '10:30', load: false, sessions }, 'Make a schedule at 10:30: worship 20, sermon 40, with no slide triggers')
    expect(((await parts('schedules')) as Schedule[]).length).toBe(before + 1)
  })

  it('asks where an import goes when the place came from the model, not the operator', async () => {
    const file = join(dir, 'Notices.txt')
    writeFileSync(file, 'Harvest supper\n\nSaturday at six')
    const [held] = await intakeAttachments(app.ctx, scope, [file])
    const folder = ((await parts('folders')) as Folder[])[0]
    await expect(act('import_files', { attachmentIds: [held.id], folderId: folder.id }, 'Import this')).rejects.toBeInstanceOf(NeedsAnswer)
    const out = await act('import_files', { attachmentIds: [held.id], folderId: folder.id }, `Import this as a new item in ${folder.name}`)
    expect(out.summary).toContain(`into “${folder.name}”`)
  })
})
