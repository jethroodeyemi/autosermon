/**
 * Macros: actions run together at one click, as ProPresenter's are.
 *
 * A macro is a named, coloured tile with a list of the same actions a slide
 * can carry (slide-actions.ts). Macros live in collections, as in
 * ProPresenter's Macros panel: a collection is a name and an order, a macro can
 * be in several (Add To) and is always in at least one, so none is ever lost
 * from sight. The rules for that live here, in one place, for the library that
 * keeps them and the window that edits them.
 */
import { tr } from './i18n'
import type { Id, Macro, MacroCollection } from './types'
import { makeId } from './defaults'
import { coerceSlideActions } from './slide-actions'

/** The tile pictures, by name; the window draws them (screens/service/macroIcons.tsx). */
export const MACRO_ICONS = [
  'macro',
  'play',
  'stop',
  'record',
  'broadcast',
  'camera',
  'microphone',
  'music',
  'message',
  'layers',
  'timer',
  'screen',
  'light',
  'star',
  'bell',
  'flag',
  'bolt',
  'cross'
] as const

export type MacroIcon = (typeof MACRO_ICONS)[number]

/** The colours Change Color offers, with the names its menu shows (`label`) and the ones the assistant gives. White words read on every one. */
export const MACRO_COLORS: ReadonlyArray<{ name: string; label: string; hex: string }> = [
  { name: 'Navy', get label() { return tr('Navy') }, hex: '#1e3a8a' },
  { name: 'Blue', get label() { return tr('Blue') }, hex: '#2563eb' },
  { name: 'Cyan', get label() { return tr('Cyan') }, hex: '#0e7490' },
  { name: 'Teal', get label() { return tr('Teal') }, hex: '#0f766e' },
  { name: 'Green', get label() { return tr('Green') }, hex: '#15803d' },
  { name: 'Olive', get label() { return tr('Olive') }, hex: '#4d7c0f' },
  { name: 'Amber', get label() { return tr('Amber') }, hex: '#b45309' },
  { name: 'Orange', get label() { return tr('Orange') }, hex: '#c2410c' },
  { name: 'Red', get label() { return tr('Red') }, hex: '#b91c1c' },
  { name: 'Pink', get label() { return tr('Pink') }, hex: '#be185d' },
  { name: 'Purple', get label() { return tr('Purple') }, hex: '#6d28d9' },
  { name: 'Gray', get label() { return tr('Gray') }, hex: '#525252' }
]

export const DEFAULT_MACRO_COLOR = MACRO_COLORS[0].hex
export const DEFAULT_MACRO_ICON: MacroIcon = 'macro'

/** The collection a library starts with, as ProPresenter's does. */
export const DEFAULT_MACRO_COLLECTION: Readonly<MacroCollection> = { id: 'macro-collection-default', get name() { return tr('Default collection') }, macroIds: [] }

const NAME_MAX = 80

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown): Id | null => (typeof v === 'string' && v.trim() && v.length <= 200 ? v : null)
const nameOf = (v: unknown, fallback: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, NAME_MAX) : fallback)
const stamp = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fallback)

export const isMacroIcon = (v: unknown): v is MacroIcon => (MACRO_ICONS as readonly unknown[]).includes(v)

/** #rrggbb, lower case; anything else is not a colour this keeps. */
export const macroColor = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null)

/** A macro, or null when it is not one. Actions that cannot be read are left out, as a slide's are. */
export const coerceMacro = (raw: unknown): Macro | null => {
  if (!isRecord(raw)) return null
  const now = Date.now()
  const createdAt = stamp(raw.createdAt, now)
  return {
    id: idOf(raw.id) ?? makeId(),
    name: nameOf(raw.name, tr('Macro')),
    color: macroColor(raw.color) ?? DEFAULT_MACRO_COLOR,
    icon: isMacroIcon(raw.icon) ? raw.icon : DEFAULT_MACRO_ICON,
    actions: coerceSlideActions(raw.actions),
    startup: raw.startup === true,
    createdAt,
    updatedAt: stamp(raw.updatedAt, createdAt)
  }
}

/** A collection, or null when it is not one; its macro ids each once. */
export const coerceMacroCollection = (raw: unknown): MacroCollection | null => {
  if (!isRecord(raw)) return null
  const ids = Array.isArray(raw.macroIds) ? raw.macroIds.map(idOf).filter((id): id is Id => id !== null) : []
  return { id: idOf(raw.id) ?? makeId(), name: nameOf(raw.name, tr('Collection')), macroIds: [...new Set(ids)] }
}

/**
 * The collections, kept to the rules: there is at least one; each names only
 * macros that exist, each once; and a macro in none goes into the first, so
 * every macro can be found. `changed` says whether anything had to move.
 */
export const settleMacroCollections = (
  macros: readonly Macro[],
  collections: readonly MacroCollection[]
): { collections: MacroCollection[]; changed: boolean } => {
  const exists = new Set(macros.map((m) => m.id))
  let changed = false
  const seenIds = new Set<Id>()
  const out: MacroCollection[] = []
  for (const c of collections) {
    // Two collections under one id are one too many: the first is kept.
    if (seenIds.has(c.id)) {
      changed = true
      continue
    }
    seenIds.add(c.id)
    const ids = [...new Set(c.macroIds.filter((id) => exists.has(id)))]
    if (ids.length !== c.macroIds.length) changed = true
    out.push(ids.length === c.macroIds.length ? c : { ...c, macroIds: ids })
  }
  if (out.length === 0) {
    out.push({ ...DEFAULT_MACRO_COLLECTION, macroIds: [] })
    changed = true
  }
  const placed = new Set(out.flatMap((c) => c.macroIds))
  const orphans = macros.filter((m) => !placed.has(m.id)).map((m) => m.id)
  if (orphans.length > 0) {
    out[0] = { ...out[0], macroIds: [...out[0].macroIds, ...orphans] }
    changed = true
  }
  return { collections: out, changed }
}

/** A collection's macros, in its order. */
export const macrosIn = (collection: MacroCollection | undefined, macros: readonly Macro[]): Macro[] => {
  if (!collection) return []
  const byId = new Map(macros.map((m) => [m.id, m]))
  return collection.macroIds.flatMap((id) => {
    const macro = byId.get(id)
    return macro ? [macro] : []
  })
}

/** "Macro", or "Macro 2" and on when that is taken: the name a new one gets. */
export const nextMacroName = (macros: readonly Macro[], base = tr('Macro')): string => {
  const taken = new Set(macros.map((m) => m.name.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`
}

/** A new, empty macro. */
export const newMacro = (name: string, now = Date.now()): Macro => ({
  id: makeId(),
  name,
  color: DEFAULT_MACRO_COLOR,
  icon: DEFAULT_MACRO_ICON,
  actions: [],
  startup: false,
  createdAt: now,
  updatedAt: now
})

/** A copy with ids of its own (Duplicate, Paste): it does what the original does, and runs at startup only if the original did. */
export const copyOfMacro = (macro: Macro, name: string, now = Date.now()): Macro => ({
  ...macro,
  id: makeId(),
  name,
  actions: macro.actions.map((a) => ({ ...a, id: makeId() })),
  createdAt: now,
  updatedAt: now
})

/** The collections with a macro added to one, at the end, if it is not there already (Add To). */
export const withMacroAdded = (collections: readonly MacroCollection[], collectionId: Id, macroId: Id): MacroCollection[] =>
  collections.map((c) => (c.id === collectionId && !c.macroIds.includes(macroId) ? { ...c, macroIds: [...c.macroIds, macroId] } : c))

/** The collections with a macro taken from one and put at the end of another (Move To). */
export const withMacroMoved = (collections: readonly MacroCollection[], fromId: Id, toId: Id, macroId: Id): MacroCollection[] =>
  withMacroAdded(
    collections.map((c) => (c.id === fromId && fromId !== toId ? { ...c, macroIds: c.macroIds.filter((id) => id !== macroId) } : c)),
    toId,
    macroId
  )

/** The collections with a macro placed at `index` in one (a drag within it). */
export const withMacroAt = (collections: readonly MacroCollection[], collectionId: Id, macroId: Id, index: number): MacroCollection[] =>
  collections.map((c) => {
    if (c.id !== collectionId) return c
    const rest = c.macroIds.filter((id) => id !== macroId)
    const at = Math.max(0, Math.min(rest.length, Math.round(index)))
    return { ...c, macroIds: [...rest.slice(0, at), macroId, ...rest.slice(at)] }
  })
