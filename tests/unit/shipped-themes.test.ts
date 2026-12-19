/**
 * The slide, scripture and AI notes themes that ship, and the ones that no
 * longer do.
 *
 * Five starters used to ship that differed only in their background colour;
 * the platform's two screens had slide themes of their own before they became
 * stage screens; and the livestream and the audience had slide, scripture and
 * notes themes named after them, the livestream's painted green. Six starters
 * that differ in kind replace the five, Lower third and Clean do what the
 * Livestream and Audience themes did (the green is the screen's own colour
 * now), and scripture and notes themes named for their look replace the
 * screen-named ones. A library that has the old ones loses them once —
 * except any the church is using or has restyled, which it keeps as its own —
 * and what wore or named one that went names its successor.
 *
 * The fonts the themes are set in ship with the app: a theme in a font the
 * computer does not have would come up in a fallback.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import {
  LAYOUT_SUCCESSORS,
  RETIRED_LAYOUTS,
  RETIRED_THEMES,
  SHIPPED_FILLS,
  THEME_SUCCESSORS,
  builtInThemes,
  defaultLayouts,
  defaultSettings,
  defaultTextStyle,
  textSlide
} from '@shared/defaults'
import type {
  Background,
  DisplayLayout,
  Layer,
  LayoutRegion,
  Message,
  MessageTheme,
  Output,
  Prop,
  Rect,
  ServiceItem,
  Settings,
  TextStyle,
  Theme
} from '@shared/types'
import { PROPS_ADDED_IN, PROPS_RENAMED, sampleProps } from '@shared/props'
import { MESSAGE_THEMES_ADDED_IN, sampleMessageThemes, sampleMessages } from '@shared/messages'
import {
  inUseBy,
  renameShippedLayouts,
  retireBuiltIns,
  retireLayouts,
  retireThemes,
  settleSamples,
  type InUse
} from '../../src/main/services/retired-builtins'

vi.mock('electron', () => ({
  app: { getPath: () => '', getVersion: () => '0.0.0' },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {},
  screen: { getAllDisplays: () => [], getPrimaryDisplay: () => null, on: () => undefined, removeListener: () => undefined }
}))

// Baked in by the build (version.ts); the restore writes it on the copy of what it replaces.
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library } = await import('../../src/main/services/library')
const { writeDocument } = await import('../../src/main/services/formats')

/* ------------------------------------------------- what used to ship */

const T0 = 1_700_000_000_000
const NONE: Background = { type: 'none', value: '' }
const BLACK: Background = { type: 'solid', value: '#000000' }
const GREEN: Background = { type: 'solid', value: '#00b140' }

/** A built-in as an older version wrote it to themes.json. */
const shippedThen = (name: string, background: Background, style: Partial<TextStyle> = {}, textRect?: Rect): Theme => ({
  id: `theme-${name.toLowerCase().replace(/\s+/g, '-')}`,
  name,
  system: true,
  active: true,
  background,
  textStyle: defaultTextStyle(style),
  layers: [],
  sampleText: 'This is a line of text',
  createdAt: T0,
  updatedAt: T0,
  ...(textRect ? { textRect } : {})
})

const OLD_STARTERS: Theme[] = [
  shippedThen('Gradient Colors', { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#4a1020,#0a0204 70%)' }),
  shippedThen('Colors', { type: 'solid', value: '#f59e0b' }, { color: '#1a1a1a' }),
  shippedThen('Starter pack', { type: 'solid', value: '#111111' }),
  shippedThen('Midnight', { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)' }),
  shippedThen('Forest', { type: 'gradient', value: 'radial-gradient(ellipse at 30% 30%,#0b3b2c,#02110c 70%)' })
]
const FULL_FRAME: Rect = { x: 80, y: 90, w: 1760, h: 820 }
const OLD_LIVESTREAM = shippedThen(
  'Livestream',
  GREEN,
  {
    align: 'left',
    verticalAlign: 'middle',
    fontSize: 60,
    autofit: 'shrink',
    padding: 36,
    boxBackground: 'rgba(8,12,20,.82)',
    boxOpacity: 100,
    shadow: { x: 0, y: 2, blur: 18, color: 'rgba(0,0,0,.9)' }
  },
  { x: 120, y: 726, w: 1680, h: 250 }
)
const OLD_AUDIENCE = shippedThen('Audience', NONE, { fontWeight: 700, verticalAlign: 'middle' }, { x: 100, y: 70, w: 1720, h: 450 })
const OLD_SCREENS: Theme[] = [
  shippedThen('Stage', NONE, { fontWeight: 700, lineHeight: 1.15 }, FULL_FRAME),
  shippedThen('Back screen', NONE, { fontWeight: 700, lineHeight: 1.15 }, FULL_FRAME),
  OLD_LIVESTREAM,
  OLD_AUDIENCE
]
/** Every theme a library from before had. */
const OLD_THEMES: Theme[] = [...OLD_STARTERS, ...OLD_SCREENS]

/** The scripture and notes themes a library from before had, as they shipped. */
const oldLayouts = (): DisplayLayout[] => {
  const body = (over: Partial<TextStyle> = {}): TextStyle => defaultTextStyle({ fontSize: null, autofit: 'shrink', ...over })
  const ref = (over: Partial<TextStyle> = {}): TextStyle =>
    defaultTextStyle({ color: '#f0a24b', fontSize: null, autofit: 'shrink', ...over })
  const base = (id: string, name: string, target: 'scripture' | 'notes', regions: LayoutRegion[], background: Background): DisplayLayout => ({
    id,
    name,
    target,
    preset: 'custom',
    background,
    regions,
    showTranslationName: target === 'scripture',
    showVerseNumber: target === 'scripture',
    verseNumberStyle: target === 'scripture' ? 'superscript' : 'hidden',
    fadeOnChange: true,
    showNoteType: false
  })
  const pair = (key: string, name: string, bg: Background, s: Rect, r: Rect, n: Rect, style: Partial<TextStyle> = {}): DisplayLayout[] => [
    base(`layout-${key}-scripture`, `${name} scripture`, 'scripture', [
      { kind: 'scripture', rect: s, style: body(style), visible: true },
      { kind: 'reference', rect: r, style: ref(style), visible: true }
    ], bg),
    base(`layout-${key}-notes`, `${name} notes`, 'notes', [{ kind: 'note', rect: n, style: body(style), visible: true }], bg)
  ]
  const shipped = defaultLayouts()
  return [
    { ...shipped.find((l) => l.id === 'layout-scripture')!, name: 'Scripture' },
    { ...shipped.find((l) => l.id === 'layout-notes')!, name: 'AI notes' },
    ...pair('stage', 'Stage', BLACK, { x: 6, y: 16, w: 88, h: 56 }, { x: 6, y: 76, w: 88, h: 10 }, { x: 6, y: 30, w: 88, h: 40 }),
    ...pair('back', 'Back screen', NONE, { x: 6, y: 16, w: 88, h: 56 }, { x: 6, y: 76, w: 88, h: 10 }, { x: 6, y: 30, w: 88, h: 40 }),
    ...pair('livestream', 'Livestream', GREEN, { x: 6, y: 67, w: 88, h: 20 }, { x: 6, y: 87, w: 88, h: 7 }, { x: 6, y: 72, w: 88, h: 16 }, {
      align: 'left',
      padding: 24,
      boxBackground: 'rgba(8,12,20,.82)'
    }),
    ...pair('audience', 'Audience', NONE, { x: 6, y: 8, w: 88, h: 30 }, { x: 6, y: 39, w: 88, h: 8 }, { x: 6, y: 10, w: 88, h: 30 })
  ]
}

const item = (id: string, themeId: string | null): ServiceItem => ({
  id,
  name: id,
  kind: 'song',
  color: '#ffffff',
  themeId,
  folderId: null,
  arrangement: null,
  tags: [],
  slides: [textSlide('Amazing grace')],
  createdAt: T0,
  updatedAt: T0
})

const output = (id: string, over: Partial<Output> = {}): Output => ({
  id,
  name: id,
  displayId: null,
  windowed: true,
  enabled: true,
  scriptureLayoutId: null,
  notesLayoutId: null,
  themeId: null,
  blackout: false,
  showTimer: false,
  layers: { media: true, slides: true, props: true, messages: true },
  ...over
})

const use = (over: Partial<InUse> = {}): InUse => ({ items: [], outputs: [], defaultThemeId: null, ...over })

const ids = (list: readonly { id: string }[]): string[] => list.map((t) => t.id)

const STARTERS = ['theme-clean', 'theme-lower-third', 'theme-bold', 'theme-serif', 'theme-boxed', 'theme-gradient']

/* ---------------------------------------------------------- the rules */

describe('retiring the old built-in themes', () => {
  it('drops every one nothing keeps: the old starters, Stage, Back screen, Livestream and Audience', () => {
    const { list, removed, kept } = retireThemes([...OLD_THEMES, ...builtInThemes()], use())
    expect(ids(list)).toEqual(STARTERS)
    expect(removed.sort()).toEqual(Object.keys(RETIRED_THEMES).sort())
    expect(kept).toEqual([])
  })

  it('keeps a starter an item wears, as the church’s own', () => {
    const { list, kept } = retireThemes(OLD_THEMES, use({ items: [item('song', 'theme-midnight')] }))
    expect(kept).toEqual(['theme-midnight'])
    const midnight = list.find((t) => t.id === 'theme-midnight')!
    expect(midnight.system).toBe(false)
    // Everything else about it is as it was, so the item's slides keep their look.
    expect({ ...midnight, system: true }).toEqual(OLD_STARTERS.find((t) => t.id === 'theme-midnight'))
    expect(list.some((t) => t.id === 'theme-forest')).toBe(false)
  })

  it('keeps a starter a screen is set to, and the one new items start with', () => {
    const { kept } = retireThemes(
      OLD_THEMES,
      use({ outputs: [output('foyer', { themeId: 'theme-forest' })], defaultThemeId: 'theme-colors' })
    )
    expect(kept.sort()).toEqual(['theme-colors', 'theme-forest'])
  })

  it('keeps a starter the church restyled, even when nothing uses it', () => {
    const restyled = OLD_THEMES.map((t) =>
      t.id === 'theme-starter-pack' ? { ...t, textStyle: { ...t.textStyle, fontFamily: 'Georgia' } } : t
    )
    expect(retireThemes(restyled, use()).kept).toEqual(['theme-starter-pack'])
    const repainted = OLD_THEMES.map((t) =>
      t.id === 'theme-colors' ? { ...t, background: { type: 'solid' as const, value: '#336699' } } : t
    )
    expect(retireThemes(repainted, use()).kept).toEqual(['theme-colors'])
    // Hidden from the menus, or with other sample words, is not a different look.
    const hidden = OLD_THEMES.map((t) => (t.id === 'theme-forest' ? { ...t, active: false, sampleText: 'Hi', updatedAt: T0 + 1 } : t))
    expect(retireThemes(hidden, use()).kept).toEqual([])
  })

  it('reads a theme that came back from disk, with every field filled in, as unchanged', () => {
    // coerceBackground adds a fit; that is not the church's doing.
    const fromDisk = OLD_THEMES.map((t) => ({ ...t, background: { ...t.background, fit: 'cover' as const } }))
    expect(retireThemes(fromDisk, use()).kept).toEqual([])
  })

  it('does not keep the Stage theme for the screen set to it: that screen becomes a stage screen', () => {
    const { removed } = retireThemes(
      OLD_THEMES,
      use({ outputs: [output('stage', { themeId: 'theme-stage' }), output('back', { themeId: 'theme-back-screen', role: 'stage' })] })
    )
    expect(removed).toContain('theme-stage')
    expect(removed).toContain('theme-back-screen')
  })

  it('keeps the Stage theme for an item that wears it', () => {
    const { list, kept } = retireThemes(OLD_THEMES, use({ items: [item('words', 'theme-stage')] }))
    expect(kept).toEqual(['theme-stage'])
    expect(list.find((t) => t.id === 'theme-stage')!.system).toBe(false)
  })

  it('drops Livestream and Audience whatever wears them, since a starter takes over; keeps them restyled', () => {
    const worn = use({
      items: [item('a', 'theme-livestream'), item('b', 'theme-audience')],
      outputs: [output('stream', { themeId: 'theme-livestream' })],
      defaultThemeId: 'theme-audience'
    })
    expect(retireThemes(OLD_THEMES, worn).removed).toEqual(expect.arrayContaining(['theme-livestream', 'theme-audience']))
    // An Audience theme still wearing the fill it had before fills were cleared is as it shipped.
    const older = OLD_THEMES.map((t) =>
      t.id === 'theme-audience'
        ? { ...t, background: { type: 'gradient' as const, value: 'radial-gradient(ellipse at 30% 30%,#0b2a52,#020617 70%)' } }
        : t
    )
    expect(retireThemes(older, use()).removed).toContain('theme-audience')
    // A livestream bar the church gave its own colour is the church's.
    const own = OLD_THEMES.map((t) =>
      t.id === 'theme-livestream' ? { ...t, textStyle: { ...t.textStyle, boxBackground: 'rgba(120,20,40,.9)' } } : t
    )
    const { kept, list } = retireThemes(own, worn)
    expect(kept).toEqual(['theme-livestream'])
    expect(list.find((t) => t.id === 'theme-livestream')!.system).toBe(false)
  })

  it('leaves a theme that is already the church’s own, whatever its id, and every other theme', () => {
    const own = { ...OLD_STARTERS[3], system: false }
    const mine: Theme = { ...OLD_STARTERS[0], id: 'mine', name: 'Mine', system: false }
    const { list, removed } = retireThemes([own, mine, ...builtInThemes()], use())
    expect(ids(list)).toEqual(['theme-midnight', 'mine', ...ids(builtInThemes())])
    expect(removed).toEqual([])
    // An id that happens to spell a property of every object is not a retired one.
    const odd: Theme = { ...OLD_STARTERS[0], id: 'constructor', system: true }
    expect(ids(retireThemes([odd], use({ outputs: [output('o', { themeId: 'toString' })] })).list)).toEqual(['constructor'])
  })
})

describe('retiring the screen-named scripture and AI notes themes', () => {
  it('drops every one as it shipped, whichever fill it still has', () => {
    const { list, removed, kept } = retireLayouts(oldLayouts())
    expect(ids(list)).toEqual(['layout-scripture', 'layout-notes'])
    expect(removed.sort()).toEqual([...RETIRED_LAYOUTS].sort())
    expect(kept).toEqual([])
  })

  it('keeps one the church restyled or renamed, as it is', () => {
    const changed = oldLayouts().map((l) =>
      l.id === 'layout-audience-scripture'
        ? { ...l, regions: l.regions.map((r) => (r.kind === 'scripture' ? { ...r, rect: { ...r.rect, y: 12 } } : r)) }
        : l.id === 'layout-livestream-notes'
          ? { ...l, name: 'Stream notes' }
          : l.id === 'layout-stage-scripture'
            ? { ...l, background: { type: 'solid' as const, value: '#202020' } }
            : l
    )
    const { list, kept } = retireLayouts(changed)
    expect(kept.sort()).toEqual(['layout-audience-scripture', 'layout-livestream-notes', 'layout-stage-scripture'])
    expect(list.find((l) => l.id === 'layout-livestream-notes')!.name).toBe('Stream notes')
  })

  it('gives the default two their new names, unless the church named them', () => {
    const { list, renamed } = renameShippedLayouts(oldLayouts())
    expect(renamed).toEqual(['layout-scripture', 'layout-notes'])
    expect(list.find((l) => l.id === 'layout-scripture')!.name).toBe('Full screen')
    expect(list.find((l) => l.id === 'layout-notes')!.name).toBe('Lower third')
    const named = oldLayouts().map((l) => (l.id === 'layout-scripture' ? { ...l, name: 'Sunday verses' } : l))
    expect(renameShippedLayouts(named).list.find((l) => l.id === 'layout-scripture')!.name).toBe('Sunday verses')
  })
})

describe('handing over to the successors', () => {
  const settingsWith = (over: { defaultThemeId?: string; scripture?: string; notes?: string }): Settings => {
    const s = defaultSettings()
    if (over.defaultThemeId) s.ui.defaultThemeId = over.defaultThemeId
    if (over.scripture) s.display.scriptureLayoutId = over.scripture
    if (over.notes) s.display.notesLayoutId = over.notes
    return s
  }

  it('moves the items, the default theme and the default scripture and notes themes', () => {
    const done = retireBuiltIns({
      themes: OLD_THEMES,
      layouts: oldLayouts(),
      items: [item('stream', 'theme-livestream'), item('room', 'theme-audience'), item('mine', 'theme-midnight'), item('none', null)],
      settings: settingsWith({ defaultThemeId: 'theme-audience', scripture: 'layout-livestream-scripture', notes: 'layout-audience-notes' }),
      retire: { themes: true, layouts: true }
    })
    expect(done.items.map((i) => i.themeId)).toEqual(['theme-lower-third', 'theme-clean', 'theme-midnight', null])
    expect(done.moved).toBe(2)
    expect(done.settings).toEqual({
      ui: { defaultThemeId: 'theme-clean' },
      display: { scriptureLayoutId: 'layout-scripture-lower-third', notesLayoutId: 'layout-notes-upper-half' }
    })
  })

  it('leaves what names a kept one, and says nothing when nothing moves', () => {
    const restyled = oldLayouts().map((l) => (l.id === 'layout-livestream-scripture' ? { ...l, name: 'Ours' } : l))
    const done = retireBuiltIns({
      themes: OLD_THEMES,
      layouts: restyled,
      items: [],
      settings: settingsWith({ scripture: 'layout-livestream-scripture' }),
      retire: { themes: true, layouts: true }
    })
    expect(done.settings).toBeNull()
    expect(done.layouts.some((l) => l.id === 'layout-livestream-scripture')).toBe(true)
  })

  it('touches only the collection it is asked to', () => {
    const done = retireBuiltIns({
      themes: OLD_THEMES,
      layouts: oldLayouts(),
      items: [item('stream', 'theme-livestream')],
      settings: settingsWith({ scripture: 'layout-audience-scripture' }),
      retire: { themes: false, layouts: true }
    })
    expect(ids(done.themes)).toEqual(ids(OLD_THEMES))
    expect(done.items[0].themeId).toBe('theme-livestream')
    expect(done.settings).toEqual({ display: { scriptureLayoutId: 'layout-scripture-upper-half' } })
  })

  it('reads a backup’s settings however they were written', () => {
    expect(inUseBy([], null)).toEqual({ items: [], outputs: [], defaultThemeId: null })
    expect(inUseBy([], { ui: 'x', display: { outputs: [null, 3, { id: 'a' }] } }).outputs).toEqual([{ id: 'a' }])
  })
})

/* ------------------------------------------------- through the library */

type Handler = (...args: unknown[]) => unknown

/** A settings patch as the settings store applies one: section by section. */
const apply = (settings: Settings, patch: unknown): void => {
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    const section = (settings as unknown as Record<string, unknown>)[key]
    if (section && typeof section === 'object' && value && typeof value === 'object') Object.assign(section, value)
  }
}

const startLibrary = async (
  dir: string,
  settings: Settings
): Promise<{ call: (key: string, ...args: unknown[]) => Promise<unknown> }> => {
  const handlers = new Map<string, Handler>()
  await library.register({
    paths: { library: dir },
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: Handler) => handlers.set(key, fn),
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async (patch: unknown) => {
      apply(settings, patch)
      return settings
    },
    services: {}
  } as unknown as ServiceContext)
  return {
    call: async (key, ...args) => {
      const fn = handlers.get(key)
      if (!fn) throw new Error(`no handler for ${key}`)
      return fn(...args)
    }
  }
}

interface Snapshot {
  themes: Theme[]
  items: ServiceItem[]
}
/** The scripture and AI notes themes that ship: the layouts that shipped, as themes since 1.0.14. */
const SCRIPTURE_IDS = defaultLayouts().map((l) => l.id)
const snapshot = async (lib: { call: (key: string) => Promise<unknown> }): Promise<Snapshot> =>
  (await lib.call('library:snapshot')) as Snapshot

describe('a library written before the old built-ins were retired', () => {
  let dir = ''
  const settings = defaultSettings()
  settings.display.outputs = [
    output('foyer', { themeId: 'theme-forest' }),
    output('stage', { themeId: 'theme-stage', scriptureLayoutId: 'layout-stage-scripture' })
  ]
  settings.ui.defaultThemeId = 'theme-audience'
  settings.display.scriptureLayoutId = 'layout-audience-scripture'
  const read = (name: string): { version: number; records: Array<{ id: string; system?: boolean }> } =>
    JSON.parse(readFileSync(join(dir, name), 'utf8'))

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-retired-'))
    writeFileSync(join(dir, 'themes.json'), JSON.stringify({ version: 2, records: OLD_THEMES }))
    writeFileSync(join(dir, 'layouts.json'), JSON.stringify({ version: 3, records: oldLayouts() }))
    writeFileSync(
      join(dir, 'items.json'),
      JSON.stringify({ version: 2, records: [item('grace', 'theme-midnight'), item('stream', 'theme-livestream')] })
    )
  })
  afterAll(async () => {
    await library.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  it('gets the new themes, keeps the ones in use as its own, loses the rest and moves what named them', async () => {
    const lib = await startLibrary(dir, settings)
    const { themes, items } = await snapshot(lib)
    for (const id of STARTERS) expect(themes.find((t) => t.id === id)?.system, id).toBe(true)
    // Worn by an item, and by a screen.
    expect(themes.find((t) => t.id === 'theme-midnight')?.system).toBe(false)
    expect(themes.find((t) => t.id === 'theme-forest')?.system).toBe(false)
    // The old scripture layouts retired as the themes were, and the ones that ship came in as themes.
    expect(ids(themes).sort()).toEqual([...STARTERS, 'theme-midnight', 'theme-forest', ...SCRIPTURE_IDS].sort())
    for (const id of SCRIPTURE_IDS) expect(themes.find((t) => t.id === id)?.system, id).toBe(true)
    expect(themes.find((t) => t.id === 'layout-scripture')?.name).toBe('Full screen')
    expect(themes.find((t) => t.id === 'layout-notes')?.name).toBe('Lower third')
    // The item that wore Livestream wears Lower third; the defaults moved to the successors.
    expect(items.find((i) => i.id === 'stream')?.themeId).toBe('theme-lower-third')
    expect(items.find((i) => i.id === 'grace')?.themeId).toBe('theme-midnight')
    expect(settings.ui.defaultThemeId).toBe('theme-clean')
    expect(settings.display.scriptureLayoutId).toBe('layout-scripture-upper-half')
    expect(settings.display.notesLayoutId).toBe('layout-notes')

    await library.dispose?.()
    expect(read('themes.json').version).toBe(5)
    // Left as it was, for a downgrade: the themes carry what it held now.
    expect(read('layouts.json').version).toBe(3)
  })

  it('opens the same the next time: nothing retired comes back, nothing kept goes', async () => {
    const lib = await startLibrary(dir, settings)
    const { themes } = await snapshot(lib)
    expect(ids(themes).sort()).toEqual([...STARTERS, 'theme-midnight', 'theme-forest', ...SCRIPTURE_IDS].sort())
    await library.dispose?.()
  })

  it('restores a backup from before the same way, against what the backup uses', async () => {
    const lib = await startLibrary(dir, settings)
    const file = join(dir, 'old.asbak')
    const backupSettings = defaultSettings()
    backupSettings.ui.defaultThemeId = 'theme-livestream'
    backupSettings.display.notesLayoutId = 'layout-livestream-notes'
    await writeDocument(
      file,
      'backup',
      {
        savedAt: T0,
        appVersion: '1.0.0',
        settings: backupSettings,
        items: [item('grace', 'theme-colors'), item('room', 'theme-audience')],
        playlists: [],
        folders: [],
        themes: OLD_THEMES,
        templates: [],
        schedules: [],
        layouts: oldLayouts(),
        media: []
      },
      [],
      undefined,
      { version: '1.0.0' }
    )
    const result = (await lib.call('doc:restore', file)) as { ok: boolean }
    expect(result.ok).toBe(true)
    const { themes, items } = await snapshot(lib)
    for (const id of STARTERS) expect(themes.some((t) => t.id === id), id).toBe(true)
    // The backup's item wears Colors.
    expect(themes.find((t) => t.id === 'theme-colors')?.system).toBe(false)
    for (const id of ['theme-midnight', 'theme-gradient-colors', 'theme-stage', 'theme-livestream', 'theme-audience']) {
      expect(themes.some((t) => t.id === id), id).toBe(false)
    }
    expect(items.find((i) => i.id === 'room')?.themeId).toBe('theme-clean')
    // The backup's layouts retired the same way; the scripture themes that ship are there, and none of the old ones.
    for (const id of SCRIPTURE_IDS) expect(themes.some((t) => t.id === id), id).toBe(true)
    for (const id of ids(oldLayouts()).filter((id) => !SCRIPTURE_IDS.includes(id))) expect(themes.some((t) => t.id === id), id).toBe(false)
    // The backup's own settings are applied, moved off what went.
    expect(settings.ui.defaultThemeId).toBe('theme-lower-third')
    expect(settings.display.notesLayoutId).toBe('layout-notes')
    await library.dispose?.()
  })
})

/* ---------------------------------------------------- what ships now */

/** Structural equality, ignoring key order. */
const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)]))
      : v

/** A text style without its colours. */
const uncoloured = (st: TextStyle): unknown => ({
  ...st,
  color: null,
  highlightColor: null,
  boxBackground: st.boxBackground ? 'box' : null,
  stroke: st.stroke ? { ...st.stroke, color: null } : null,
  shadow: st.shadow ? { ...st.shadow, color: null } : null
})

/** A theme's look without its colours: what is left when only the colours differ. */
const shape = (t: Theme): unknown => ({
  textStyle: uncoloured(t.textStyle),
  textRect: t.textRect ?? null,
  layers: t.layers.map((l: Layer) => ({ ...l, ...(l.kind === 'shape' ? { fill: null } : {}) }))
})

const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('the slide themes that ship', () => {
  const shipped = builtInThemes()

  it('are the six starters, built in and offered in the menus', () => {
    expect(ids(shipped)).toEqual(STARTERS)
    for (const t of shipped) {
      expect(t.system, t.id).toBe(true)
      expect(t.active, t.id).toBe(true)
      expect(t.sampleText.trim(), t.id).not.toBe('')
    }
    expect(shipped.some((t) => t.id in RETIRED_THEMES)).toBe(false)
  })

  it('take over from Livestream and Audience, and Lower third and Clean have no fill', () => {
    for (const [from, to] of Object.entries(THEME_SUCCESSORS)) {
      expect(RETIRED_THEMES[from], from).toBe('replaced')
      expect(shipped.find((t) => t.id === to)?.background.type, to).toBe('none')
    }
    expect(JSON.stringify(shipped)).not.toContain('00b140')
  })

  it('differ from each other in more than their background', () => {
    for (const a of shipped) {
      for (const b of shipped) {
        if (a === b) continue
        const look = (t: Theme): unknown => ({ textStyle: t.textStyle, textRect: t.textRect ?? null, layers: t.layers })
        expect(same(look(a), look(b)), `${a.name} and ${b.name} differ only in background`).toBe(false)
        // Nor only in colour: a font, a place, a case, a box or a layer of their own.
        expect(same(shape(a), shape(b)), `${a.name} and ${b.name} differ only in colour`).toBe(false)
      }
    }
  })

  it('never put a layer over the words: a theme’s layers are stamped above the slide', () => {
    for (const t of shipped) {
      if (!t.textRect) {
        expect(t.layers, `${t.name} has layers but no place for the words`).toEqual([])
        continue
      }
      const p = t.textStyle.padding
      const words: Rect = { x: t.textRect.x + p, y: t.textRect.y + p, w: t.textRect.w - 2 * p, h: t.textRect.h - 2 * p }
      for (const layer of t.layers) expect(intersects(layer.rect, words), `${t.name}: ${layer.name}`).toBe(false)
    }
  })

  it('keep everything on the canvas, with layer ids unique within each theme', () => {
    const on = (r: Rect): boolean => r.x >= 0 && r.y >= 0 && r.x + r.w <= 1920 && r.y + r.h <= 1080
    for (const t of shipped) {
      if (t.textRect) expect(on(t.textRect), t.name).toBe(true)
      for (const l of t.layers) expect(on(l.rect), `${t.name}: ${l.name}`).toBe(true)
      expect(new Set(t.layers.map((l) => l.id)).size, t.name).toBe(t.layers.length)
    }
  })
})

describe('the scripture and AI notes themes that ship', () => {
  const shipped = defaultLayouts()
  const scripture = shipped.filter((l) => l.target === 'scripture')
  const notes = shipped.filter((l) => l.target === 'notes')

  it('are five for scripture and four for AI notes, the defaults first of each', () => {
    expect(ids(scripture)).toEqual([
      'layout-scripture',
      'layout-scripture-lower-third',
      'layout-scripture-upper-half',
      'layout-scripture-left',
      'layout-scripture-minimal'
    ])
    expect(ids(notes)).toEqual(['layout-notes', 'layout-notes-full-screen', 'layout-notes-upper-half', 'layout-notes-quote'])
    const settings = defaultSettings()
    expect(settings.display.scriptureLayoutId).toBe(scripture[0].id)
    expect(settings.display.notesLayoutId).toBe(notes[0].id)
    expect(new Set(scripture.map((l) => l.name)).size).toBe(scripture.length)
    expect(new Set(notes.map((l) => l.name)).size).toBe(notes.length)
  })

  it('have no fill and no green anywhere', () => {
    for (const l of shipped) expect(l.background, l.name).toEqual({ type: 'none', value: '' })
    expect(JSON.stringify(shipped)).not.toContain('00b140')
  })

  it('hold the regions their kind paints, inside the canvas', () => {
    for (const l of scripture) expect(l.regions.map((r) => r.kind).sort(), l.name).toEqual(['reference', 'scripture'])
    for (const l of notes) expect(l.regions.map((r) => r.kind), l.name).toEqual(['note'])
    for (const l of shipped) {
      for (const r of l.regions) {
        expect(r.rect.x >= 0 && r.rect.y >= 0 && r.rect.x + r.rect.w <= 100 && r.rect.y + r.rect.h <= 100, `${l.name}: ${r.kind}`).toBe(true)
      }
    }
  })

  it('differ from the others of their kind in more than colour', () => {
    const shapeOf = (l: DisplayLayout): unknown => ({
      regions: l.regions.map((r) => ({ kind: r.kind, rect: r.rect, style: uncoloured(r.style) })),
      verses: [l.showVerseNumber, l.verseNumberStyle]
    })
    for (const family of [scripture, notes]) {
      for (const a of family) {
        for (const b of family) {
          if (a !== b) expect(same(shapeOf(a), shapeOf(b)), `${a.name} and ${b.name}`).toBe(false)
        }
      }
    }
  })

  it('take over from every retired one, each with one of its own kind', () => {
    expect(Object.keys(LAYOUT_SUCCESSORS).sort()).toEqual([...RETIRED_LAYOUTS].sort())
    const old = new Map(oldLayouts().map((l) => [l.id, l]))
    for (const [from, to] of Object.entries(LAYOUT_SUCCESSORS)) {
      const next = shipped.find((l) => l.id === to)
      expect(next, `${from} → ${to}`).toBeTruthy()
      expect(next!.target, from).toBe(old.get(from)!.target)
    }
    expect(shipped.some((l) => RETIRED_LAYOUTS.includes(l.id))).toBe(false)
  })

  it('leave nothing retired in the fills that are cleared on older libraries', () => {
    for (const id of Object.keys(SHIPPED_FILLS)) {
      expect(RETIRED_LAYOUTS.includes(id) || id in RETIRED_THEMES, id).toBe(false)
      expect(shipped.some((l) => l.id === id) || builtInThemes().some((t) => t.id === id), id).toBe(true)
    }
  })
})

/* ------------------------------------------- props and message themes */

/** A design's look without its colours or its words: kinds, places, fonts and sizes. */
const designShape = (layers: readonly Layer[]): unknown =>
  layers.map((l) => ({
    kind: l.kind,
    rect: l.rect,
    ...(l.kind === 'text' || l.kind === 'timer' ? { style: uncoloured(l.style) } : {}),
    ...(l.kind === 'shape' ? { shape: l.shape, radius: l.radius } : {}),
    ...(l.kind === 'text' ? { scroll: l.scroll ?? null } : {})
  }))

const onCanvas = (r: Rect): boolean => r.x >= 0 && r.y >= 0 && r.x + r.w <= 1920 && r.y + r.h <= 1080

describe('the sample props and message themes', () => {
  const props = sampleProps(1)
  const themes = sampleMessageThemes(1)

  it('are six props and four message themes under standard names', () => {
    expect(props.map((p) => p.name)).toEqual(['Announcement ticker', 'Lower third', 'Corner tag', 'Countdown', 'Website', 'Title card'])
    expect(themes.map((t) => t.name)).toEqual(['Bottom ticker', 'Top banner', 'Corner notice', 'Alert'])
    expect(new Set([...props, ...themes].map((d) => d.id)).size).toBe(props.length + themes.length)
  })

  it('are transparent, since they sit over the slide, with every layer on the canvas', () => {
    for (const d of [...props, ...themes]) {
      expect(d.slide.background, d.name).toEqual({ type: 'none', value: '' })
      for (const l of d.slide.layers) expect(onCanvas(l.rect), `${d.name}: ${l.name}`).toBe(true)
      expect(new Set(d.slide.layers.map((l) => l.id)).size, d.name).toBe(d.slide.layers.length)
    }
  })

  it('differ from each other in more than colour', () => {
    for (const family of [props, themes] as Array<Array<{ name: string; slide: { layers: Layer[] } }>>) {
      for (const a of family) {
        for (const b of family) {
          if (a !== b) expect(same(designShape(a.slide.layers), designShape(b.slide.layers)), `${a.name} and ${b.name}`).toBe(false)
        }
      }
    }
  })

  it('set every word in a bundled font, and the countdown on the app’s timer', () => {
    const families = new Set(
      [...readFileSync(resolve(__dirname, '../../src/renderer/src/theme/fonts.css'), 'utf8').matchAll(/font-family:\s*'([^']+)'/g)].map(
        (m) => m[1]
      )
    )
    for (const d of [...props, ...themes]) {
      for (const l of d.slide.layers) {
        if (l.kind === 'text' || l.kind === 'timer') expect(families.has(l.style.fontFamily), `${d.name}: ${l.name}`).toBe(true)
      }
    }
    expect(props.find((p) => p.id === 'prop-countdown')!.slide.layers.some((l) => l.kind === 'timer')).toBe(true)
    expect(props.find((p) => p.id === 'prop-announcements')!.slide.layers.some((l) => l.kind === 'text' && l.scroll?.enabled)).toBe(true)
  })

  it('give each message theme its one text box, and the sample messages a theme that fits them', () => {
    for (const t of themes) {
      const box = t.slide.layers.find((l) => l.id === t.textLayerId)
      expect(box?.kind, t.name).toBe('text')
    }
    const byId = new Map(themes.map((t) => [t.id, t]))
    for (const m of sampleMessages(1)) expect(byId.has(m.themeId!), m.name).toBe(true)
    expect(sampleMessages(1).find((m) => m.id === 'msg-nursery')!.themeId).toBe('msgtheme-corner-notice')
    expect(sampleMessages(1).find((m) => m.id === 'msg-announcement')!.themeId).toBe('msgtheme-bottom-ticker')
  })
})

describe('settling the samples of a library from before', () => {
  /** The props a version 1 library had: the three samples under the names they shipped with. */
  const v1Props = (): Prop[] =>
    sampleProps(1)
      .filter((p) => !(p.id in PROPS_ADDED_IN))
      .map((p) => ({ ...p, name: Object.prototype.hasOwnProperty.call(PROPS_RENAMED, p.id) ? PROPS_RENAMED[p.id] : p.name }))

  it('adds the samples it has never had and gives untouched ones their standard names', () => {
    const { list, added, renamed } = settleSamples(v1Props(), sampleProps(), 1, PROPS_ADDED_IN, PROPS_RENAMED)
    expect(added).toEqual(['prop-countdown', 'prop-website', 'prop-title-card'])
    expect(renamed).toEqual(['prop-announcements', 'prop-corner-text'])
    expect(list.map((p) => p.name)).toEqual(sampleProps().map((p) => p.name))
  })

  it('leaves one the church edited, does not bring back one it deleted, and keeps its own', () => {
    const edited = v1Props()
      .filter((p) => p.id !== 'prop-lower-third')
      .map((p) =>
        p.id === 'prop-corner-text'
          ? {
              ...p,
              slide: {
                ...p.slide,
                layers: p.slide.layers.map((l) => (l.kind === 'text' ? { ...l, text: 'Grace Chapel' } : l))
              }
            }
          : p
      )
    const own: Prop = { ...sampleProps(1)[0], id: 'mine', name: 'Mine' }
    const { list, renamed } = settleSamples([...edited, own], sampleProps(), 1, PROPS_ADDED_IN, PROPS_RENAMED)
    expect(renamed).toEqual(['prop-announcements'])
    expect(list.find((p) => p.id === 'prop-corner-text')!.name).toBe('Corner text')
    expect(list.some((p) => p.id === 'prop-lower-third'), 'a deleted sample came back').toBe(false)
    expect(list.find((p) => p.id === 'mine')).toEqual(own)
  })

  it('does it once: a library already at this version is given nothing', () => {
    const { list, added } = settleSamples(v1Props().slice(0, 1), sampleProps(), 2, PROPS_ADDED_IN, PROPS_RENAMED)
    expect(added).toEqual([])
    expect(list.map((p) => p.id)).toEqual(['prop-announcements'])
  })

  it('adds the new message themes to a library that had the first two', () => {
    const first = sampleMessageThemes(1).filter((t) => !(t.id in MESSAGE_THEMES_ADDED_IN))
    const { list, added } = settleSamples(first, sampleMessageThemes(), 1, MESSAGE_THEMES_ADDED_IN)
    expect(added).toEqual(['msgtheme-corner-notice', 'msgtheme-alert'])
    expect(list.map((t) => t.id)).toEqual(sampleMessageThemes().map((t) => t.id))
  })

  it('does so through the library, writing the files at the new version, and leaves the messages alone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'autosermon-samples-'))
    try {
      const props = v1Props().filter((p) => p.id !== 'prop-lower-third')
      const themes = sampleMessageThemes(1).filter((t) => !(t.id in MESSAGE_THEMES_ADDED_IN))
      const messages = [{ ...sampleMessages(1)[0], id: 'only', name: 'Only' }]
      writeFileSync(join(dir, 'props.json'), JSON.stringify({ version: 1, records: props }))
      writeFileSync(join(dir, 'message-themes.json'), JSON.stringify({ version: 1, records: themes }))
      writeFileSync(join(dir, 'messages.json'), JSON.stringify({ version: 1, records: messages }))
      const lib = await startLibrary(dir, defaultSettings())
      const snap = (await lib.call('library:snapshot')) as { props: Prop[]; messageThemes: MessageTheme[]; messages: Message[] }
      expect(snap.props.map((p) => p.id)).toEqual([
        'prop-announcements',
        'prop-corner-text',
        'prop-countdown',
        'prop-website',
        'prop-title-card'
      ])
      expect(snap.props[0].name).toBe('Announcement ticker')
      expect(snap.messageThemes.map((t) => t.id)).toEqual(sampleMessageThemes().map((t) => t.id))
      expect(snap.messages.map((m) => m.id)).toEqual(['only'])
      await library.dispose?.()
      const version = (name: string): number => (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { version: number }).version
      expect(version('props.json')).toBe(2)
      expect(version('message-themes.json')).toBe(2)

      // Opened again, the lower third the church deleted stays deleted, and nothing is added twice.
      const again = await startLibrary(dir, defaultSettings())
      const next = (await again.call('library:snapshot')) as { props: Prop[] }
      expect(next.props.map((p) => p.id)).toEqual(snap.props.map((p) => p.id))
      await library.dispose?.()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the fonts', () => {
  const root = resolve(__dirname, '../..')
  const fontsCss = readFileSync(join(root, 'src/renderer/src/theme/fonts.css'), 'utf8')
  const families = new Set([...fontsCss.matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]))

  it('bundles every font a shipped theme is set in, and the editor offers Inter, Anton and Playfair Display', () => {
    for (const t of builtInThemes()) expect(families.has(t.textStyle.fontFamily), `${t.name}: ${t.textStyle.fontFamily}`).toBe(true)
    for (const l of defaultLayouts()) {
      for (const r of l.regions) expect(families.has(r.style.fontFamily), `${l.name}: ${r.style.fontFamily}`).toBe(true)
    }
    for (const family of ['Geist', 'Geist Mono', 'Inter', 'Anton', 'Playfair Display']) expect(families.has(family), family).toBe(true)
  })

  it('has every file its rules name, latin and latin-ext, and their licences', () => {
    const urls = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1])
    expect(urls.length).toBeGreaterThan(0)
    for (const url of urls) {
      const file = resolve(root, 'src/renderer/src/theme', url)
      expect(existsSync(file), url).toBe(true)
      expect(readFileSync(file).subarray(0, 4).toString('latin1'), url).toBe('wOF2')
    }
    for (const family of families) {
      const rules = fontsCss.split('@font-face').filter((r) => r.includes(`'${family}'`))
      expect(rules.some((r) => r.includes('U+0000-00FF')), `${family} latin`).toBe(true)
      expect(rules.some((r) => r.includes('U+0100-02BA')), `${family} latin-ext`).toBe(true)
      expect(rules.every((r) => r.includes('font-display: block')), family).toBe(true)
    }
    for (const name of ['Geist', 'GeistMono', 'Inter', 'Anton', 'PlayfairDisplay']) {
      const licence = readFileSync(join(root, `src/renderer/src/assets/fonts/${name}-OFL.txt`), 'utf8')
      expect(licence, name).toContain('SIL OPEN FONT LICENSE Version 1.1')
    }
  })

  it('come from the app, not the internet', () => {
    for (const page of ['src/renderer/index.html', 'src/renderer/projection.html']) {
      const html = readFileSync(join(root, page), 'utf8')
      expect(html, page).not.toMatch(/fonts\.(googleapis|gstatic)\.com/)
    }
    expect(readFileSync(join(root, 'src/renderer/src/theme/global.css'), 'utf8')).toContain("@import './fonts.css';")
  })
})

describe('a library written before themes matched text boxes by name', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-named-'))
    // The built-ins as they shipped before they had a Title box, and a church's own theme.
    const old = builtInThemes().map(({ textSlots: _slots, ...t }) => t)
    const own = { ...old[0], id: 'theme-own', name: 'Ours', system: false }
    writeFileSync(join(dir, 'themes.json'), JSON.stringify({ version: 3, records: [...old, own] }))
    // A song whose box is called by its first line, as every made box was, and one a church named.
    const song = item('song', null)
    song.slides = [
      { ...textSlide(''), id: 's1', layers: [{ ...textSlide('').layers[0], id: 'l1', name: 'Amazing grace', text: 'Amazing grace\nhow sweet' }] },
      { ...textSlide(''), id: 's2', layers: [{ ...textSlide('').layers[0], id: 'l2', name: 'points-title', text: 'Point one' }] }
    ]
    writeFileSync(join(dir, 'items.json'), JSON.stringify({ version: 2, records: [song] }))
  })
  afterAll(async () => {
    await library.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  it('gives the built-ins their Title box, names made boxes Text, and leaves what a church chose', async () => {
    const lib = await startLibrary(dir, defaultSettings())
    const { themes, items } = await snapshot(lib)
    for (const t of builtInThemes()) expect(themes.find((x) => x.id === t.id)?.textSlots?.map((s) => s.name), t.name).toEqual(['Title'])
    expect(themes.find((t) => t.id === 'theme-own')?.textSlots).toBeUndefined()
    const song = items.find((i) => i.id === 'song')!
    expect(song.slides.map((s) => s.layers[0].name)).toEqual(['Text', 'points-title'])
    await library.dispose?.()
    const written = (name: string): number => (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { version: number }).version
    expect(written('themes.json')).toBe(5)
    expect(written('items.json')).toBe(3)
  })
})
