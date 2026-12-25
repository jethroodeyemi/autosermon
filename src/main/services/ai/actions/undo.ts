/**
 * What the assistant changed, kept so "undo that" can put it back.
 *
 * Every write an action makes to the library, the settings or the screens'
 * setup records the record as it was before, grouped by the action that made
 * it. `undo_last` takes the newest group and restores each record in reverse:
 * an edit is saved back as it was, something made is removed (to Recovery,
 * where the library keeps one), and something deleted comes back — from
 * Recovery for items, playlists and schedules, from the copy kept here for
 * the rest.
 *
 * Only the assistant's own changes are here. What the operator does by hand
 * has the app's own undo where it has one, and is never rolled back by this —
 * and a record the operator has changed since the assistant did is left as
 * they have it: each change keeps what its record read when the action ended,
 * and a record that reads differently by the time of the undo is skipped, not
 * written over.
 */
import { createHash } from 'node:crypto'
import type { AppTimer, Folder, Id, Look, LibraryCollection, Macro, MacroCollection, MediaAsset, Message, MessageTheme, Output, Playlist, PlaylistFolder, Prop, Schedule, ServiceItem, StageLayout, TextTemplate, Theme, ThemeCategory } from '@shared/types'
import type { ServiceContext } from '../../../context'
import { assetsInUse, assetsOnScreen } from '../../media-use'

export type UndoKind =
  | 'item'
  | 'playlist'
  | 'schedule'
  | 'folder'
  | 'playlistFolder'
  | 'prop'
  | 'theme'
  | 'themeCategory'
  | 'stageLayout'
  | 'message'
  | 'messageTheme'
  | 'template'
  | 'settings'
  | 'output'
  | 'media'
  /** Every saved look and the live one, as one record: id is 'looks'. */
  | 'looks'
  | 'macro'
  /** The Macros tab's collections, as one record: id is 'macroCollections'. */
  | 'macroCollections'
  /** A timer: how it is set, not where its clock stands. */
  | 'timer'

export interface UndoChange {
  kind: UndoKind
  /** The record's id; for settings, the dotted paths. */
  id: Id
  /** What it was. Null when the action made it. For settings, a patch of the old values. */
  before: unknown | null
  /** The action deleted it. */
  deleted?: boolean
  /**
   * What the record read when the action ended (a short fingerprint), so an undo
   * can tell that someone changed it since. Left out for a change that was
   * never sealed, which is restored without the check.
   */
  after?: string
  /** What to call it when the undo leaves it alone. */
  name?: string
}

export interface UndoGroup {
  id: string
  at: number
  /** What the request did, as the log said it. */
  label: string
  changes: UndoChange[]
  /**
   * The request it belongs to. "Undo that" means everything one request did —
   * the ticker's words and its speed, changed by two actions — so the actions
   * of one request share a group.
   */
  key?: string
  /** How many actions the group holds. */
  actions: number
}

const MAX_GROUPS = 50

export class UndoLog {
  private groups: UndoGroup[] = []
  private open: UndoGroup | null = null
  /** Whether the action in progress changed anything (a second change to a record still counts). */
  private touched = false
  private counter = 0

  /**
   * Starts collecting the changes of one action. With a key, an action of the
   * same request as the newest group joins that group.
   */
  begin(label: string, key?: string): void {
    const latest = this.groups[this.groups.length - 1]
    if (key && latest?.key === key) {
      this.groups.pop()
      this.open = latest
      this.touched = false
      return
    }
    this.touched = false
    this.open = { id: `undo-${Date.now().toString(36)}-${(this.counter++).toString(36)}`, at: Date.now(), label, changes: [], ...(key ? { key } : {}), actions: 0 }
  }

  /** Records one change of the action in progress. */
  remember(change: UndoChange): void {
    if (!this.open) this.begin('Change')
    // The first state of a record in one action is the one to go back to.
    const group = this.open as UndoGroup
    this.touched = true
    if (group.changes.some((c) => c.kind === change.kind && c.id === change.id && !change.deleted)) return
    group.changes.push(structuredCloneSafe(change))
  }

  /** Closes the action: kept when it (or its request) changed anything, under the summary it ended with. */
  end(label?: string): void {
    const group = this.open
    this.open = null
    if (!group || group.changes.length === 0) return
    if (this.touched) {
      group.actions += 1
      if (label) group.label = group.actions === 1 ? label : `${group.label.replace(/ \(and \d+ more\)$/, '')} (and ${group.actions - 1} more)`
    }
    this.groups.push(group)
    if (this.groups.length > MAX_GROUPS) this.groups.splice(0, this.groups.length - MAX_GROUPS)
  }

  /**
   * Notes what each record of the action in progress reads now, before the
   * action is closed: the state its undo expects to find. A record an earlier
   * action of the same request changed is read again, so the group always
   * expects the request's last word.
   */
  async seal(ctx: ServiceContext): Promise<void> {
    const group = this.open
    if (!group) return
    const read = reader(ctx)
    for (const change of group.changes) {
      try {
        const current = await read(change.kind, change.id)
        change.name = nameOf(change.kind, current, change.before)
        // A made record is removed (a folder only while empty, a picture only while unused), and a deleted one has nothing to compare.
        if (change.deleted || change.before === null) delete change.after
        else change.after = fingerprint(shaped(change, current))
      } catch {
        delete change.after
      }
    }
  }

  /** Drops the action in progress (it failed before it changed anything that should be undone). */
  discard(): void {
    this.open = null
  }

  latest(): UndoGroup | null {
    return this.groups[this.groups.length - 1] ?? null
  }

  take(): UndoGroup | null {
    return this.groups.pop() ?? null
  }

  list(): UndoGroup[] {
    return [...this.groups]
  }

  clear(): void {
    this.groups = []
    this.open = null
  }
}

function structuredCloneSafe<T>(value: T): T {
  try {
    return structuredClone(value)
  } catch {
    return JSON.parse(JSON.stringify(value)) as T
  }
}

/* ---------------------------------------------------- what a record reads now */

const COLLECTIONS: Partial<Record<UndoKind, LibraryCollection>> = {
  playlist: 'playlists',
  schedule: 'schedules',
  folder: 'folders',
  playlistFolder: 'playlistFolders',
  prop: 'props',
  theme: 'themes',
  themeCategory: 'themeCategories',
  stageLayout: 'stageLayouts',
  message: 'messages',
  messageTheme: 'messageThemes',
  template: 'templates',
  macro: 'macros',
  timer: 'timers'
}

/** Reads a record as it is now; undefined when it is not there. A collection is read once per reader. */
const reader = (ctx: ServiceContext) => {
  const loaded = new Map<LibraryCollection, Array<{ id: Id }>>()
  return async (kind: UndoKind, id: Id): Promise<unknown> => {
    switch (kind) {
      case 'item':
        return ctx.services.library?.getItem(id)
      case 'settings':
        return ctx.settings()
      case 'output':
        return (await ctx.invoke('program:outputs')).find((o) => o.id === id)
      case 'media':
        return ctx.services.media?.get(id)
      case 'looks':
        return ctx.invoke('program:looks')
      case 'macroCollections':
        return (await ctx.invoke('library:parts', ['macroCollections'], null)).macroCollections
      default: {
        const collection = COLLECTIONS[kind]
        if (!collection) return undefined
        if (!loaded.has(collection)) {
          const parts = (await ctx.invoke('library:parts', [collection], null)) as Record<string, unknown>
          loaded.set(collection, (parts[collection] as Array<{ id: Id }> | undefined) ?? [])
        }
        return loaded.get(collection)?.find((r) => r.id === id)
      }
    }
  }
}

const NOUN: Record<UndoKind, string> = {
  item: 'a presentation',
  playlist: 'a playlist',
  schedule: 'a schedule',
  folder: 'a folder',
  playlistFolder: 'a playlist folder',
  prop: 'a prop',
  theme: 'a theme',
  themeCategory: 'a theme category',
  stageLayout: 'a stage layout',
  message: 'a message',
  messageTheme: 'a message theme',
  template: 'a template',
  settings: 'some settings',
  output: 'a screen',
  media: 'a media file',
  looks: 'the saved looks',
  macro: 'a macro',
  macroCollections: 'the macro collections',
  timer: 'a timer'
}

/** What to call a record when the undo says what it left alone: its name in quotes, else what kind of thing it is. */
const nameOf = (kind: UndoKind, current: unknown, before: unknown): string => {
  if (kind === 'settings' || kind === 'looks' || kind === 'macroCollections') return NOUN[kind]
  for (const record of [current, before]) {
    const r = record as { name?: unknown; title?: unknown } | null | undefined
    if (typeof r?.name === 'string' && r.name.trim()) return `“${r.name.trim()}”`
    if (typeof r?.title === 'string' && r.title.trim()) return `“${r.title.trim()}”`
  }
  return NOUN[kind]
}

const isPlain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/** The part of a record that `template` names, nested the same way. */
const pick = (current: unknown, template: unknown): unknown => {
  if (!isPlain(template)) return current ?? null
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(template)) out[key] = pick(isPlain(current) ? current[key] : undefined, template[key])
  return out
}

/**
 * What an undo compares: all of a record, but for settings and media only the
 * fields the action touched (the rest is free to change without the undo
 * minding).
 */
const shaped = (change: UndoChange, current: unknown): unknown => {
  if (change.kind === 'settings' || change.kind === 'media') {
    if (!isPlain(change.before)) throw new Error('nothing to compare')
    return pick(current, change.before)
  }
  return current
}

const stable = (value: unknown): string =>
  JSON.stringify(value ?? null, (key, v: unknown) => {
    // A save stamps the time on a record; a record is unchanged when only that moved.
    if (key === 'updatedAt') return undefined
    return isPlain(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v
  })

const fingerprint = (value: unknown): string => createHash('sha1').update(stable(value)).digest('hex').slice(0, 16)

/* ------------------------------------------------------------- restoring */

/**
 * Whether anything holds or shows a picture or video the assistant brought in.
 * It was made this session, so everything that can hold it is in memory: no
 * file left unread can be the only thing using it.
 */
const mediaInUse = (ctx: ServiceContext, id: Id): boolean => {
  const library = ctx.services.library
  if (!library) return true
  if (assetsInUse(library.assetHolders()).has(id)) return true
  return assetsOnScreen(ctx.services.program?.state()).has(id)
}

/**
 * Whether a folder the assistant made holds anything now: an item or a
 * folder, or for a playlist folder a playlist or a folder. Deleting one sends
 * what it holds to Recovery, and a folder's items out of every playlist.
 *
 * Changes are undone newest first, so whatever the same request put in it is
 * out again by now; anything still there was put there by someone else, or
 * its own undo was skipped. Its direct contents are enough to ask about:
 * anything deeper is in a folder in it.
 */
const folderHolds = async (ctx: ServiceContext, kind: 'folder' | 'playlistFolder', id: Id): Promise<boolean> => {
  if (kind === 'folder') {
    const { folders = [], items = [] } = await ctx.invoke('library:parts', ['folders', 'items'], null)
    return folders.some((f) => f.parentId === id) || items.some((i) => i.folderId === id)
  }
  const { playlistFolders = [], playlists = [] } = await ctx.invoke('library:parts', ['playlistFolders', 'playlists'], null)
  return playlistFolders.some((f) => f.parentId === id) || playlists.some((p) => p.folderId === id)
}

/** Puts one record back. 'kept' when it was left alone on purpose. */
const restoreOne = async (ctx: ServiceContext, change: UndoChange): Promise<'done' | 'kept'> => {
  const { kind, id, before, deleted } = change
  switch (kind) {
    case 'item':
      if (deleted) await ctx.invoke('library:restoreItem', id)
      else if (before === null) await ctx.invoke('library:deleteItem', id)
      else await ctx.invoke('library:saveItem', before as ServiceItem)
      return 'done'
    case 'playlist':
      if (deleted) await ctx.invoke('library:restoreItem', id)
      else if (before === null) await ctx.invoke('library:deletePlaylist', id)
      else await ctx.invoke('library:savePlaylist', before as Playlist)
      return 'done'
    case 'schedule': {
      if (deleted) {
        await ctx.invoke('library:restoreItem', id)
        return 'done'
      }
      if (before === null) {
        await ctx.invoke('library:deleteSchedule', id)
        return 'done'
      }
      const saved = await ctx.invoke('library:saveSchedule', before as Schedule)
      // The schedule running is a copy of its own; the loaded one follows.
      if (ctx.services.timer?.scheduleId() === saved.id) await ctx.invoke('timer:setSchedule', saved)
      return 'done'
    }
    case 'folder':
      if (deleted) {
        // One that held something is in Recovery whole; an empty one is made again.
        const held = (await ctx.services.library?.snapshot())?.deleted.some((d) => d.id === id)
        if (held) await ctx.invoke('library:restoreItem', id)
        else if (before) await ctx.invoke('library:saveFolder', before as Folder)
      } else if (before === null) {
        // Made by the assistant: it goes only while empty, never with what someone has filed in it since.
        if (await folderHolds(ctx, 'folder', id)) return 'kept'
        await ctx.invoke('library:deleteFolder', id)
      } else await ctx.invoke('library:saveFolder', before as Folder)
      return 'done'
    case 'playlistFolder':
      if (before === null) {
        if (await folderHolds(ctx, 'playlistFolder', id)) return 'kept'
        await ctx.invoke('library:deletePlaylistFolder', id)
      } else await ctx.invoke('library:savePlaylistFolder', before as PlaylistFolder)
      return 'done'
    case 'prop':
      if (before === null) await ctx.invoke('props:delete', id)
      else await ctx.invoke('props:save', before as Prop)
      return 'done'
    case 'macro':
      if (before === null) await ctx.invoke('macros:delete', id)
      else await ctx.invoke('macros:save', before as Macro)
      return 'done'
    case 'macroCollections':
      await ctx.invoke('macros:saveCollections', before as MacroCollection[])
      return 'done'
    case 'timer':
      if (before === null) await ctx.invoke('timers:delete', id)
      else await ctx.invoke('timers:save', before as AppTimer)
      return 'done'
    case 'theme':
      if (before === null) await ctx.invoke('library:deleteTheme', id)
      else await ctx.invoke('library:saveTheme', before as Theme)
      return 'done'
    case 'themeCategory':
      if (before === null) await ctx.invoke('library:deleteThemeCategory', id)
      else await ctx.invoke('library:saveThemeCategory', before as ThemeCategory)
      return 'done'
    case 'stageLayout':
      if (before === null) await ctx.invoke('library:deleteStageLayout', id)
      else await ctx.invoke('library:saveStageLayout', before as StageLayout)
      return 'done'
    case 'message':
      if (before === null) await ctx.invoke('messages:delete', id)
      else await ctx.invoke('messages:save', before as Message)
      return 'done'
    case 'messageTheme':
      if (before === null) await ctx.invoke('messages:deleteTheme', id)
      else await ctx.invoke('messages:saveTheme', before as MessageTheme)
      return 'done'
    case 'template':
      if (before === null) await ctx.invoke('library:deleteTemplate', id)
      else await ctx.invoke('library:saveTemplate', before as TextTemplate)
      return 'done'
    case 'settings':
      await ctx.invoke('settings:patch', before as never)
      return 'done'
    case 'output': {
      if (before === null) {
        await ctx.invoke('program:removeOutput', id)
        return 'done'
      }
      const was = before as Output
      // A size or a part it did not have is taken off again.
      const { id: _same, ...kept } = was
      const rest: Partial<Output> = { ...kept, size: was.size, target: was.target ?? null }
      if (deleted) {
        // Under the id it had: the looks and slide actions that name it find it again.
        const made = await ctx.invoke('program:addOutput', was.name, was.displayId, { windowed: was.windowed, id, size: was.size, target: was.target })
        await ctx.invoke('program:updateOutput', made.id, rest)
      } else {
        await ctx.invoke('program:updateOutput', id, rest)
      }
      return 'done'
    }
    case 'media': {
      if (before === null) {
        // Made by the assistant: it goes, unless a slide, a theme or a screen has come to use it.
        if (!ctx.services.media?.get(id)) return 'done'
        if (mediaInUse(ctx, id)) return 'kept'
        await ctx.invoke('media:delete', id, 'file')
        return 'done'
      }
      const saved = await ctx.invoke('media:update', id, before as Partial<MediaAsset>)
      if (!saved) throw new Error('That media file is no longer in the library.')
      return 'done'
    }
    case 'looks': {
      // The looks as they were, the ones made since gone, and the screens back in the look that was live.
      const was = before as { looks: Look[]; liveLookId: Id }
      for (const look of was.looks) await ctx.invoke('program:saveLook', look)
      const now = await ctx.invoke('program:looks')
      for (const look of now.looks) if (!was.looks.some((l) => l.id === look.id)) await ctx.invoke('program:removeLook', look.id)
      await ctx.invoke('program:applyLook', was.liveLookId)
      return 'done'
    }
  }
}

/** What an undo did, record by record. */
export interface UndoReport {
  /** Put back. */
  restored: string[]
  /** Left as someone has changed it since the action. */
  changed: string[]
  /** Kept because a slide, a theme or a screen uses it, or (a folder) something is in it. */
  inUse: string[]
  /** Could not be put back. */
  failed: string[]
}

/**
 * Puts back everything one action changed, newest change first. A record that
 * reads differently from how the action left it has been changed since by
 * someone else, and stays as it is; one that cannot be put back does not stop
 * the rest.
 *
 * Every record is read before the first is written: putting one back can move
 * another (a screen restored goes into the look that is live), and that is
 * not a change by someone else.
 */
export const restoreGroup = async (ctx: ServiceContext, group: UndoGroup): Promise<UndoReport> => {
  const report: UndoReport = { restored: [], changed: [], inUse: [], failed: [] }
  const read = reader(ctx)
  const changedSince = new Set<UndoChange>()
  for (const change of group.changes) {
    if (change.after === undefined) continue
    try {
      if (fingerprint(shaped(change, await read(change.kind, change.id))) !== change.after) changedSince.add(change)
    } catch {
      // Unreadable now: the restore below says if it cannot be done.
    }
  }
  for (const change of [...group.changes].reverse()) {
    const name = change.name ?? NOUN[change.kind]
    if (changedSince.has(change)) {
      report.changed.push(name)
      continue
    }
    try {
      ;((await restoreOne(ctx, change)) === 'done' ? report.restored : report.inUse).push(name)
    } catch {
      report.failed.push(name)
    }
  }
  return report
}
