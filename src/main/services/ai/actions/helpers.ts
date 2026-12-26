/**
 * What every domain's executors share: saving through the handlers with the
 * record's previous state remembered for undo, the links an action offers,
 * and small readers for arguments.
 */
import { appLanguage, tr, trx } from '../../../../shared/i18n'
import type { AssistantLink, AssistantTarget, Id, ServiceItem, Theme } from '@shared/types'
import { ActionError, type ActionEnv, type ActionEffect } from './types'
import type { UndoKind } from './undo'

export const clone = <T>(value: T): T => structuredClone(value)

/** Records a record's state before an action changes it; `null` for one the action makes. */
export const remember = (env: ActionEnv, kind: UndoKind, id: Id, before: unknown | null, deleted = false): void =>
  env.undo.remember({ kind, id, before: before === null ? null : clone(before), ...(deleted ? { deleted: true } : {}) })

/** Saves an item through the library's own handler, remembering it for undo. */
export const saveItem = async (env: ActionEnv, next: ServiceItem, before: ServiceItem | null): Promise<ServiceItem> => {
  remember(env, 'item', next.id, before)
  return env.ctx.invoke('library:saveItem', { ...next, updatedAt: Date.now() })
}

export const link = (label: string, target: AssistantTarget): AssistantLink => ({ label, target })

export const openItem = (id: Id, slide?: number): AssistantLink => link(trx('verb', 'Open'), { kind: 'item', id, ...(slide !== undefined ? { slide } : {}) })
export const editItem = (id: Id, slide?: number): AssistantLink =>
  link(tr('Open in editor'), { kind: 'editor', id, ...(slide !== undefined ? { slide } : {}) })

export const effect = (name: string, args: Record<string, unknown> = {}): ActionEffect => ({ name, args })

/** The theme new items start in, when it still exists. */
export const defaultTheme = (env: ActionEnv): Theme | null => {
  const id = env.ctx.settings().ui.defaultThemeId
  return (id ? env.ctx.services.library?.getTheme(id) : undefined) ?? null
}

export const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Quotes a name for a summary. */
export const q = (name: string): string => `“${name}”`

/** JSON with every object's keys in order, so two equal values always read the same. */
export const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : v
  )

/** "a", "a and b", "a, b and c". */
export const andList = (parts: string[]): string =>
  parts.length <= 1 ? (parts[0] ?? '') : tr('{names} and {last}', { names: parts.slice(0, -1).join(', '), last: parts[parts.length - 1] })

/** Words for a card, cut to a line: what the operator reads to know what goes. */
export const gist = (text: string, max = 60): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

/**
 * What changes between two values, field by field, for a card: "fontSize 64 →
 * 80, color #fff → #f5b942". Objects are compared by the fields they hold;
 * only the fields that differ are named.
 */
export const fieldChanges = (before: Record<string, unknown>, after: Record<string, unknown>, keys?: string[], options: { filledOnly?: boolean } = {}): string[] => {
  const empty = (v: unknown): boolean => v === undefined || v === null || v === ''
  const show = (v: unknown): string => {
    if (empty(v)) return tr('none')
    if (typeof v === 'object') return gist(JSON.stringify(v), 40)
    return gist(String(v), 40)
  }
  const out: string[] = []
  for (const key of keys ?? [...new Set([...Object.keys(before), ...Object.keys(after)])]) {
    if (stableJson(before[key] ?? null) === stableJson(after[key] ?? null)) continue
    // Filling in what was empty takes nothing away.
    if (options.filledOnly && empty(before[key])) continue
    out.push(`${key} ${show(before[key])} → ${show(after[key])}`)
  }
  return out
}

/** Splits words into slides at blank lines, as Import text does by paragraph. */
export const paragraphs = (text: string): string[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)

/** A list of indices, checked against a count. */
export const indices = (value: unknown, count: number, what: string): number[] => {
  const raw = Array.isArray(value) ? value : [value]
  const out: number[] = []
  for (const entry of raw) {
    const n = typeof entry === 'number' ? entry : Number(entry)
    if (!Number.isInteger(n) || n < 0 || n >= count) {
      throw new ActionError(count ? `${what} ${String(entry)} is out of range: there are ${count}, numbered 0 to ${count - 1}.` : `There are no ${what}s.`)
    }
    if (!out.includes(n)) out.push(n)
  }
  return out
}

/** The library service, which every library action needs. */
export const library = (env: ActionEnv): NonNullable<ActionEnv['ctx']['services']['library']> => {
  const lib = env.ctx.services.library
  if (!lib) throw new ActionError('The library is not available yet.')
  return lib
}

/** The app's own words for its modes, kinds and states, as they are shown; anything else as it is. */
const CODE_WORDS: Record<string, string> = {
  get off() { return tr('off') },
  get on() { return tr('on') },
  get assist() { return tr('Assist') },
  get auto() { return tr('auto') },
  get peer() { return tr('Peer') },
  get local() { return tr('Local') },
  get cloud() { return trx('transcription', 'Cloud') },
  get granted() { return tr('Granted') },
  get denied() { return tr('Not allowed') },
  get restricted() { return tr('Not allowed') },
  get text() { return tr('text') },
  get timer() { return tr('timer') },
  get clock() { return tr('clock') },
  get image() { return tr('image') },
  get video() { return tr('Video') },
  get shape() { return tr('shape') },
  get media() { return tr('Media') },
  get message() { return tr('Message') },
  get scripture() { return tr('Scripture') },
  get song() { return tr('Song') },
  get slides() { return tr('Slides') },
  get clear() { return tr('Clear') },
  get macro() { return tr('Macro') },
  get prop() { return tr('Prop') },
  get look() { return tr('Look') }
}
export const codeWord = (value: unknown): string => (appLanguage() === 'en' ? undefined : CODE_WORDS[String(value)]) ?? String(value)
