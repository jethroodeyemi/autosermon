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
 * has the app's own undo where it has one, and is never rolled back by this.
 */
import type { Folder, Id, Look, Message, MessageTheme, Output, Playlist, Prop, Schedule, ServiceItem, StageLayout, TextTemplate, Theme, DisplayLayout } from '@shared/types'
import type { ServiceContext } from '../../../context'

export type UndoKind =
  | 'item'
  | 'playlist'
  | 'schedule'
  | 'folder'
  | 'prop'
  | 'theme'
  | 'layout'
  | 'stageLayout'
  | 'message'
  | 'messageTheme'
  | 'template'
  | 'settings'
  | 'output'
  | 'media'
  /** Every saved look and the live one, as one record: id is 'looks'. */
  | 'looks'

export interface UndoChange {
  kind: UndoKind
  /** The record's id; for settings, the dotted paths. */
  id: Id
  /** What it was. Null when the action made it. For settings, a patch of the old values. */
  before: unknown | null
  /** The action deleted it. */
  deleted?: boolean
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

/* ------------------------------------------------------------- restoring */

const restoreOne = async (ctx: ServiceContext, change: UndoChange): Promise<void> => {
  const { kind, id, before, deleted } = change
  switch (kind) {
    case 'item':
      if (deleted) return void (await ctx.invoke('library:restoreItem', id))
      if (before === null) return void (await ctx.invoke('library:deleteItem', id))
      return void (await ctx.invoke('library:saveItem', before as ServiceItem))
    case 'playlist':
      if (deleted) return void (await ctx.invoke('library:restoreItem', id))
      if (before === null) return void (await ctx.invoke('library:deletePlaylist', id))
      return void (await ctx.invoke('library:savePlaylist', before as Playlist))
    case 'schedule': {
      if (deleted) return void (await ctx.invoke('library:restoreItem', id))
      if (before === null) return void (await ctx.invoke('library:deleteSchedule', id))
      const saved = await ctx.invoke('library:saveSchedule', before as Schedule)
      // The Timer runs its own copy; the one it has loaded follows.
      if (ctx.services.timer?.scheduleId() === saved.id) await ctx.invoke('timer:setSchedule', saved)
      return
    }
    case 'folder':
      if (before === null) return void (await ctx.invoke('library:deleteFolder', id))
      return void (await ctx.invoke('library:saveFolder', before as Folder))
    case 'prop':
      if (before === null) return void (await ctx.invoke('props:delete', id))
      return void (await ctx.invoke('props:save', before as Prop))
    case 'theme':
      if (before === null) return void (await ctx.invoke('library:deleteTheme', id))
      return void (await ctx.invoke('library:saveTheme', before as Theme))
    case 'layout':
      if (before === null) return void (await ctx.invoke('library:deleteLayout', id))
      return void (await ctx.invoke('library:saveLayout', before as DisplayLayout))
    case 'stageLayout':
      if (before === null) return void (await ctx.invoke('library:deleteStageLayout', id))
      return void (await ctx.invoke('library:saveStageLayout', before as StageLayout))
    case 'message':
      if (before === null) return void (await ctx.invoke('messages:delete', id))
      return void (await ctx.invoke('messages:save', before as Message))
    case 'messageTheme':
      if (before === null) return void (await ctx.invoke('messages:deleteTheme', id))
      return void (await ctx.invoke('messages:saveTheme', before as MessageTheme))
    case 'template':
      if (before === null) return void (await ctx.invoke('library:deleteTemplate', id))
      return void (await ctx.invoke('library:saveTemplate', before as TextTemplate))
    case 'settings':
      return void (await ctx.invoke('settings:patch', before as never))
    case 'output': {
      if (before === null) return void (await ctx.invoke('program:removeOutput', id))
      const was = before as Output
      if (deleted) {
        const made = await ctx.invoke('program:addOutput', was.name, was.displayId, { windowed: was.windowed })
        const { id: _old, ...rest } = was
        return void (await ctx.invoke('program:updateOutput', made.id, rest))
      }
      const { id: _same, ...rest } = was
      return void (await ctx.invoke('program:updateOutput', id, rest))
    }
    case 'media':
      if (before === null) return
      return void (await ctx.invoke('media:update', id, before as never))
    case 'looks': {
      // The looks as they were, the ones made since gone, and the screens back in the look that was live.
      const was = before as { looks: Look[]; liveLookId: Id }
      for (const look of was.looks) await ctx.invoke('program:saveLook', look)
      const now = await ctx.invoke('program:looks')
      for (const look of now.looks) if (!was.looks.some((l) => l.id === look.id)) await ctx.invoke('program:removeLook', look.id)
      return void (await ctx.invoke('program:applyLook', was.liveLookId))
    }
  }
}

/** Puts back everything one action changed, newest change first. */
export const restoreGroup = async (ctx: ServiceContext, group: UndoGroup): Promise<void> => {
  for (const change of [...group.changes].reverse()) await restoreOne(ctx, change)
}
