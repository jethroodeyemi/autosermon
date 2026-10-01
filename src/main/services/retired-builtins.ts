/**
 * Built-in themes and layouts that no longer ship, taken out of a library.
 *
 * Pure functions over plain records, so the rule that decides what a church
 * loses can be tested without a library behind it. The library runs them
 * once, when it opens a file written before they were retired, and again on
 * a restored backup from before then (library.ts).
 *
 * What goes (RETIRED_THEMES, RETIRED_LAYOUTS in @shared/defaults):
 *
 *  - The five starter themes 1.0 shipped, which differed only in colour.
 *  - The Stage and Back screen themes: the platform's screens are stage
 *    screens now, laid out by a stage layout.
 *  - The Livestream and Audience themes, which Lower third and Clean do the
 *    same as (THEME_SUCCESSORS); a screen's colour is its own now.
 *  - Every scripture and AI notes theme named after a screen, each with the
 *    shipped one that takes over from it (LAYOUT_SUCCESSORS).
 *
 * What stays, whatever its id, as the church's own (no longer built-in):
 *
 *  - Anything but a Stage or Back screen theme the church has restyled since
 *    it shipped.
 *  - A starter, or a Stage or Back screen theme, the church is using: one an
 *    item wears or new items start with, and a starter a screen is set to.
 *    A screen on the Stage or Back screen theme does not keep it: the
 *    program makes that screen a stage screen, which has no theme.
 *
 * What a Livestream or Audience theme, or a screen-named layout, was doing is
 * handed to its successor instead: the items that wore it and the defaults
 * that named it (`successor`). The screens that named one are the program's
 * (program.ts), with the same maps.
 *
 * Sample props and message themes change the other way: none has gone, new
 * ones have been added and two props given standard names (`settleSamples`).
 */
import type {
  Background,
  DisplayLayout,
  Id,
  LayoutRegion,
  Output,
  Rect,
  ServiceItem,
  Slide,
  TextStyle,
  Theme
} from '@shared/types'
import {
  LAYOUT_SUCCESSORS,
  RENAMED_LAYOUTS,
  RETIRED_LAYOUTS,
  RETIRED_THEMES,
  THEME_SUCCESSORS,
  defaultLayouts,
  defaultTextStyle
} from '@shared/defaults'

/** What the library is using right now, as far as the retired built-ins are concerned. */
export interface InUse {
  items: readonly ServiceItem[]
  /** Settings › Outputs › Screens. */
  outputs: readonly Output[]
  /** The theme new items start with. */
  defaultThemeId: Id | null | undefined
}

export interface Retired<T> {
  /** The list without what was retired, and with what was kept no longer built-in. */
  list: T[]
  removed: Id[]
  /** Retired ids the church was using or had restyled, kept as its own. */
  kept: Id[]
}

const NO_FILL: Background = { type: 'none', value: '' }

/* ------------------------------------------------- as they shipped */

/**
 * The retired slide themes as they shipped, frozen here rather than built
 * from the presets, which may change: what tells one a church restyled from
 * one it never touched. More than one fill where a later version cleared the
 * one it shipped with.
 */
const SHIPPED_THEMES: Readonly<
  Record<Id, { backgrounds: Background[]; textStyle: Partial<TextStyle>; textRect?: Rect }>
> = {
  'theme-gradient-colors': {
    backgrounds: [{ type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#4a1020,#0a0204 70%)' }],
    textStyle: {}
  },
  'theme-colors': { backgrounds: [{ type: 'solid', value: '#f59e0b' }], textStyle: { color: '#1a1a1a' } },
  'theme-starter-pack': { backgrounds: [{ type: 'solid', value: '#111111' }], textStyle: {} },
  'theme-midnight': {
    backgrounds: [{ type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)' }],
    textStyle: {}
  },
  'theme-forest': {
    backgrounds: [{ type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b3b2c,#02110c 70%)' }],
    textStyle: {}
  },
  'theme-livestream': {
    backgrounds: [{ type: 'solid', value: '#00b140' }],
    textStyle: {
      align: 'left',
      verticalAlign: 'middle',
      fontSize: 60,
      autofit: 'shrink',
      padding: 36,
      boxBackground: 'rgba(8,12,20,.82)',
      boxOpacity: 100,
      shadow: { x: 0, y: 2, blur: 18, color: 'rgba(0,0,0,.9)' }
    },
    textRect: { x: 120, y: 726, w: 1680, h: 250 }
  },
  'theme-audience': {
    backgrounds: [NO_FILL, { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)' }],
    textStyle: { fontWeight: 700, verticalAlign: 'middle' },
    textRect: { x: 100, y: 70, w: 1720, h: 450 }
  }
}

/**
 * The screen-named scripture and AI notes themes as they shipped, from
 * 5 Sep 2026 until they were retired, built the way they were built then.
 */
const SHIPPED_LAYOUTS: Readonly<Record<Id, { layout: DisplayLayout; backgrounds: Background[] }>> = (() => {
  const body = (over: Partial<TextStyle> = {}): TextStyle => defaultTextStyle({ fontSize: null, autofit: 'shrink', ...over })
  const ref = (over: Partial<TextStyle> = {}): TextStyle =>
    defaultTextStyle({ color: '#f0a24b', fontSize: null, autofit: 'shrink', ...over })
  const black: Background = { type: 'solid', value: '#000000' }
  const grey: Background = { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#2a2a2a,#050505 70%)' }
  const out: Record<Id, { layout: DisplayLayout; backgrounds: Background[] }> = {}
  const pair = (
    key: string,
    name: string,
    backgrounds: Background[],
    scripture: Rect,
    reference: Rect,
    note: Rect,
    style: Partial<TextStyle> = {}
  ): void => {
    const regions: LayoutRegion[] = [
      { kind: 'scripture', rect: scripture, style: body(style), visible: true },
      { kind: 'reference', rect: reference, style: ref(style), visible: true }
    ]
    out[`layout-${key}-scripture`] = {
      backgrounds,
      layout: {
        id: `layout-${key}-scripture`,
        name: `${name} scripture`,
        target: 'scripture',
        preset: 'custom',
        background: backgrounds[0],
        regions,
        showTranslationName: true,
        showVerseNumber: true,
        verseNumberStyle: 'superscript',
        fadeOnChange: true,
        showNoteType: false
      }
    }
    out[`layout-${key}-notes`] = {
      backgrounds,
      layout: {
        id: `layout-${key}-notes`,
        name: `${name} notes`,
        target: 'notes',
        preset: 'custom',
        background: backgrounds[0],
        regions: [{ kind: 'note', rect: note, style: body(style), visible: true }],
        showTranslationName: false,
        showVerseNumber: false,
        verseNumberStyle: 'hidden',
        fadeOnChange: true,
        showNoteType: false
      }
    }
  }
  const frame = [{ x: 6, y: 16, w: 88, h: 56 }, { x: 6, y: 76, w: 88, h: 10 }, { x: 6, y: 30, w: 88, h: 40 }] as const
  pair('stage', 'Stage', [black, NO_FILL], ...frame)
  pair('back', 'Back screen', [black, NO_FILL], ...frame)
  pair(
    'livestream',
    'Livestream',
    [{ type: 'solid', value: '#00b140' }],
    { x: 6, y: 67, w: 88, h: 20 },
    { x: 6, y: 87, w: 88, h: 7 },
    { x: 6, y: 72, w: 88, h: 16 },
    { align: 'left', padding: 24, boxBackground: 'rgba(8,12,20,.82)' }
  )
  pair('audience', 'Audience', [NO_FILL, grey], { x: 6, y: 8, w: 88, h: 30 }, { x: 6, y: 39, w: 88, h: 8 }, { x: 6, y: 10, w: 88, h: 30 })
  return out
})()

/* ---------------------------------------------------------- helpers */

/** Which kind of retired theme an id is, if any; an own key only, whatever the id spells. */
const retiredKind = (id: unknown): 'starter' | 'screen' | 'replaced' | undefined =>
  typeof id === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_THEMES, id) ? RETIRED_THEMES[id] : undefined

/** The screens a Stage or Back screen theme leaves behind: they become stage screens (program.ts). */
const becomesStage = (o: Output): boolean => o.role === 'stage' || retiredKind(o.themeId) === 'screen'

/** Structural equality, ignoring key order and absent-versus-undefined. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  for (const key of new Set([...Object.keys(ra), ...Object.keys(rb)])) if (!same(ra[key], rb[key])) return false
  return true
}

/** One of the fills it shipped with: nothing picked, dimmed or pointed at a file since. */
export const shippedFill = (bg: Background, fills: readonly Background[]): boolean =>
  !bg.assetId && !bg.dim && fills.some((f) => f.type === bg.type && (f.value ?? '') === (bg.value ?? ''))

/** Whether a retired theme still looks the way it shipped: its fill, its text and its place, nothing added. */
const themeAsShipped = (theme: Theme): boolean => {
  const shipped = SHIPPED_THEMES[theme.id]
  if (!shipped) return false
  return (
    shippedFill(theme.background, shipped.backgrounds) &&
    same(theme.textStyle, defaultTextStyle(shipped.textStyle)) &&
    theme.layers.length === 0 &&
    same(theme.textRect ?? null, shipped.textRect ?? null)
  )
}

/** Whether a retired layout still is as it shipped, name included. */
const layoutAsShipped = (layout: DisplayLayout): boolean => {
  const shipped = Object.prototype.hasOwnProperty.call(SHIPPED_LAYOUTS, layout.id) ? SHIPPED_LAYOUTS[layout.id] : undefined
  if (!shipped) return false
  const { background, ...rest } = layout
  const { background: _shippedBackground, ...shippedRest } = shipped.layout
  return shippedFill(background, shipped.backgrounds) && same(rest, shippedRest)
}

/* ------------------------------------------------------------ rules */

/**
 * Themes without the retired built-ins.
 *
 * Only a theme still flagged built-in is considered: one already kept as the
 * church's own, by an earlier run or in a backup taken since, is theirs.
 */
export function retireThemes(themes: readonly Theme[], use: InUse): Retired<Theme> {
  const list: Theme[] = []
  const removed: Id[] = []
  const kept: Id[] = []
  for (const theme of themes) {
    const kind = theme.system ? retiredKind(theme.id) : undefined
    if (!kind) {
      list.push(theme)
      continue
    }
    const worn = use.items.some((item) => item.themeId === theme.id) || use.defaultThemeId === theme.id
    const keep =
      // A Stage or Back screen theme was only ever a platform screen's look, restyled or not.
      (kind !== 'screen' && !themeAsShipped(theme)) ||
      (kind !== 'replaced' && worn) ||
      (kind === 'starter' && use.outputs.some((o) => !becomesStage(o) && o.themeId === theme.id))
    if (keep) {
      list.push({ ...theme, system: false })
      kept.push(theme.id)
    } else {
      removed.push(theme.id)
    }
  }
  return { list, removed, kept }
}

/**
 * Layouts without the screen-named ones, except one the church restyled or
 * renamed, which stays as it is. Layouts are not flagged built-in, so that
 * one is simply left alone.
 */
export function retireLayouts(layouts: readonly DisplayLayout[]): Retired<DisplayLayout> {
  const list: DisplayLayout[] = []
  const removed: Id[] = []
  const kept: Id[] = []
  for (const layout of layouts) {
    if (!RETIRED_LAYOUTS.includes(layout.id)) {
      list.push(layout)
    } else if (layoutAsShipped(layout)) {
      removed.push(layout.id)
    } else {
      list.push(layout)
      kept.push(layout.id)
    }
  }
  return { list, removed, kept }
}

/**
 * The default scripture and AI notes themes under the names they ship with
 * now, where they still have the names they shipped with before. One a
 * church renamed keeps its name.
 */
export function renameShippedLayouts(layouts: readonly DisplayLayout[]): { list: DisplayLayout[]; renamed: Id[] } {
  const names = new Map(defaultLayouts().map((l) => [l.id, l.name]))
  const renamed: Id[] = []
  const list = layouts.map((layout) => {
    const old = Object.prototype.hasOwnProperty.call(RENAMED_LAYOUTS, layout.id) ? RENAMED_LAYOUTS[layout.id] : undefined
    const now = names.get(layout.id)
    if (!old || !now || layout.name !== old) return layout
    renamed.push(layout.id)
    return { ...layout, name: now }
  })
  return { list, renamed }
}

/**
 * What an id hands over to, when it named something retired and removed:
 * its successor, or the id itself when it names anything else.
 */
export const successor = <T extends Id | null | undefined>(
  id: T,
  removed: ReadonlySet<Id>,
  successors: Readonly<Record<Id, Id>>
): T | Id =>
  id && removed.has(id) && Object.prototype.hasOwnProperty.call(successors, id) ? successors[id] : id

/* -------------------------------------------- props and message themes */

/** The parts of a prop or message theme that make its look: its layers and whether it has a fill. */
const sameDesign = (a: Slide, b: Slide): boolean =>
  same(a.layers, b.layers) && a.background.type === b.background.type && (a.background.value ?? '') === (b.background.value ?? '')

/**
 * A sample collection — props, or message themes — brought up to what ships
 * now, for a library whose file was written at `version`.
 *
 * Samples that first shipped after that version (`addedIn`) are added where
 * the library has none by that id; the older ones are not, so one the church
 * deleted stays deleted. A sample that has been given a standard name since
 * (`renamed`, its old name) takes it, if the church has changed nothing about
 * it. Nothing else is touched. These collections have no built-in flag: a
 * sample is the church's own from the moment it is laid down.
 */
export function settleSamples<T extends { id: Id; name: string; slide: Slide }>(
  list: readonly T[],
  shipped: readonly T[],
  version: number,
  addedIn: Readonly<Record<Id, number>>,
  renamed: Readonly<Record<Id, string>> = {}
): { list: T[]; added: Id[]; renamed: Id[] } {
  const now = new Map(shipped.map((s) => [s.id, s]))
  const done: Id[] = []
  const next = list.map((entry) => {
    const old = Object.prototype.hasOwnProperty.call(renamed, entry.id) ? renamed[entry.id] : undefined
    const current = now.get(entry.id)
    if (!old || !current || entry.name !== old || !sameDesign(entry.slide, current.slide)) return entry
    done.push(entry.id)
    return { ...entry, name: current.name }
  })
  const added: Id[] = []
  for (const sample of shipped) {
    const since = Object.prototype.hasOwnProperty.call(addedIn, sample.id) ? addedIn[sample.id] : 0
    if (since <= version || next.some((entry) => entry.id === sample.id)) continue
    next.push(sample)
    added.push(sample.id)
  }
  return { list: next, added, renamed: done }
}

/* -------------------------------------------------------- all of it */

/** Settings as a backup carries them: as they were saved, unchecked. */
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const idOrNull = (v: unknown): Id | null => (typeof v === 'string' && v ? v : null)

/** What a library is using, read from its items and its settings. */
export const inUseBy = (items: readonly ServiceItem[], settings: unknown): InUse => {
  const s = record(settings)
  const outputs = record(s.display).outputs
  return {
    items,
    outputs: Array.isArray(outputs) ? outputs.filter((o) => Object.keys(record(o)).length > 0).map((o) => o as Output) : [],
    defaultThemeId: idOrNull(record(s.ui).defaultThemeId)
  }
}

/** The settings a retirement changes: only what named something it removed. */
export interface SettingsPatch {
  ui?: { defaultThemeId: Id }
  display?: { scriptureLayoutId?: Id; notesLayoutId?: Id }
}

export interface Retirement {
  themes: Theme[]
  layouts: DisplayLayout[]
  /** The items, with any that wore a removed Livestream or Audience theme wearing its successor. */
  items: ServiceItem[]
  /** How many items that was. */
  moved: number
  /** For the settings, or null when nothing in them named what went. */
  settings: SettingsPatch | null
  /** One line per thing done, for the log. */
  notes: string[]
}

/**
 * Everything retired from one library at once: its themes and layouts, and
 * what named the ones removed — its items and its settings — handed to their
 * successors. `themes` and `layouts` say which of the two to retire, so each
 * is done once, by its own collection's version.
 */
export function retireBuiltIns(input: {
  themes: readonly Theme[]
  layouts: readonly DisplayLayout[]
  items: readonly ServiceItem[]
  settings: unknown
  retire: { themes: boolean; layouts: boolean }
}): Retirement {
  const notes: string[] = []
  const use = inUseBy(input.items, input.settings)
  let themes = [...input.themes]
  let layouts = [...input.layouts]
  const goneThemes = new Set<Id>()
  const goneLayouts = new Set<Id>()

  if (input.retire.themes) {
    const retired = retireThemes(themes, use)
    themes = retired.list
    retired.removed.forEach((id) => goneThemes.add(id))
    if (retired.removed.length) notes.push(`retired the built-in themes ${retired.removed.join(', ')}`)
    if (retired.kept.length) notes.push(`kept ${retired.kept.join(', ')} as the church's own`)
  }
  if (input.retire.layouts) {
    const retired = retireLayouts(layouts)
    const renamed = renameShippedLayouts(retired.list)
    layouts = renamed.list
    retired.removed.forEach((id) => goneLayouts.add(id))
    if (retired.removed.length) notes.push(`retired the built-in layouts ${retired.removed.join(', ')}`)
    if (retired.kept.length) notes.push(`kept the restyled layouts ${retired.kept.join(', ')}`)
    if (renamed.renamed.length) notes.push(`renamed the layouts ${renamed.renamed.join(', ')}`)
  }

  let moved = 0
  const items = input.items.map((item) => {
    const next = successor(item.themeId, goneThemes, THEME_SUCCESSORS)
    if (next === item.themeId) return item
    moved += 1
    return { ...item, themeId: next }
  })
  if (moved) notes.push(`${moved} item(s) moved to the themes that replaced theirs`)

  const s = record(input.settings)
  const display = record(s.display)
  const patch: SettingsPatch = {}
  const theme = idOrNull(record(s.ui).defaultThemeId)
  const themeNext = successor(theme, goneThemes, THEME_SUCCESSORS)
  if (themeNext && themeNext !== theme) patch.ui = { defaultThemeId: themeNext }
  for (const field of ['scriptureLayoutId', 'notesLayoutId'] as const) {
    const id = idOrNull(display[field])
    const next = successor(id, goneLayouts, LAYOUT_SUCCESSORS)
    if (next && next !== id) patch.display = { ...patch.display, [field]: next }
  }
  const settings = patch.ui || patch.display ? patch : null
  if (settings) notes.push(`moved the defaults to ${JSON.stringify(settings)}`)

  return { themes, layouts, items, moved, settings, notes }
}
