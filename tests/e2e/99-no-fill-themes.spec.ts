/**
 * The packaged scripture and AI notes themes ship with no fill: a background
 * from the media dock, or the screen's own colour, shows behind them. None of
 * them is green; a livestream's keying green is the screen's colour.
 *
 * A library written before holds the fills the default two shipped with.
 * Those are cleared once, when the library is next opened, and only where the
 * fill is still exactly the one that shipped: a theme the church changed
 * stays as it is. The notes theme came a version after the scripture one, so
 * a library already past the first is asked only about that.
 *
 * The themes that were named after a screen — the Stage, Back screen,
 * Livestream and Audience slide, scripture and notes themes — no longer ship.
 * An older library that has them loses them, except one the church restyled.
 *
 * Until 1.0.14 the scripture and AI notes themes were layouts of their own,
 * kept in layouts.json. They are themes now, each with its layout's id: an
 * older library's layouts are settled as they always were, then made themes,
 * once, and their file is read but never written, left for a build from before.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Background, DisplayLayout, Rect, TextStyle, Theme } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { PRESET_BACKGROUNDS, builtInThemes, defaultLayouts, defaultTextStyle } from '../../src/shared/defaults'

const CLEAR_LAYOUTS = ['layout-scripture', 'layout-notes']
const SCREENS = ['stage', 'back', 'livestream', 'audience']
const RETIRED_LAYOUTS = SCREENS.flatMap((s) => [`layout-${s}-scripture`, `layout-${s}-notes`])
const RETIRED_THEMES = ['theme-stage', 'theme-back-screen', 'theme-livestream', 'theme-audience']
const BLACK: Background = { type: 'solid', value: '#000000' }
const GREEN: Background = { type: 'solid', value: '#00b140' }
const NONE: Background = { type: 'none', value: '' }

/** Each theme's fill, as "type|value": the scripture and AI notes ones by their layouts' ids. */
const fills = async (h: Harness): Promise<Record<string, string>> => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const out: Record<string, string> = {}
  for (const t of snap.themes) out[t.id] = `${t.background.type}|${t.background.value ?? ''}`
  return out
}

/** The fills that shipped before 30 Sep 2026, by id. */
const OLD: Record<string, Background> = {
  'layout-scripture': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'layout-notes': BLACK,
  'layout-stage-scripture': BLACK,
  'layout-stage-notes': BLACK,
  'layout-back-scripture': BLACK,
  'layout-back-notes': BLACK,
  'layout-livestream-scripture': GREEN,
  'layout-livestream-notes': GREEN,
  'layout-audience-scripture': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'layout-audience-notes': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'theme-stage': BLACK,
  'theme-back-screen': BLACK,
  'theme-livestream': GREEN,
  'theme-audience': { type: 'gradient', value: PRESET_BACKGROUNDS[0] }
}

/** The scripture and notes themes an older library has, as they shipped. */
const olderLayouts = (): DisplayLayout[] => {
  const body = (over: Partial<TextStyle> = {}): TextStyle => defaultTextStyle({ fontSize: null, autofit: 'shrink', ...over })
  const ref = (over: Partial<TextStyle> = {}): TextStyle =>
    defaultTextStyle({ color: '#f0a24b', fontSize: null, autofit: 'shrink', ...over })
  const frames: Record<string, [string, Rect, Rect, Rect, Partial<TextStyle>]> = {
    stage: ['Stage', { x: 6, y: 16, w: 88, h: 56 }, { x: 6, y: 76, w: 88, h: 10 }, { x: 6, y: 30, w: 88, h: 40 }, {}],
    back: ['Back screen', { x: 6, y: 16, w: 88, h: 56 }, { x: 6, y: 76, w: 88, h: 10 }, { x: 6, y: 30, w: 88, h: 40 }, {}],
    livestream: [
      'Livestream',
      { x: 6, y: 67, w: 88, h: 20 },
      { x: 6, y: 87, w: 88, h: 7 },
      { x: 6, y: 72, w: 88, h: 16 },
      { align: 'left', padding: 24, boxBackground: 'rgba(8,12,20,.82)' }
    ],
    audience: ['Audience', { x: 6, y: 8, w: 88, h: 30 }, { x: 6, y: 39, w: 88, h: 8 }, { x: 6, y: 10, w: 88, h: 30 }, {}]
  }
  const shipped = defaultLayouts()
  const out: DisplayLayout[] = [
    { ...shipped.find((l) => l.id === 'layout-scripture')!, name: 'Scripture' },
    { ...shipped.find((l) => l.id === 'layout-notes')!, name: 'AI notes' }
  ]
  for (const key of SCREENS) {
    const [name, s, r, n, style] = frames[key]
    const common = { preset: 'custom' as const, background: key === 'livestream' ? GREEN : NONE, fadeOnChange: true, showNoteType: false }
    out.push({
      ...common,
      id: `layout-${key}-scripture`,
      name: `${name} scripture`,
      target: 'scripture',
      regions: [
        { kind: 'scripture', rect: s, style: body(style), visible: true },
        { kind: 'reference', rect: r, style: ref(style), visible: true }
      ],
      showTranslationName: true,
      showVerseNumber: true,
      verseNumberStyle: 'superscript'
    })
    out.push({
      ...common,
      id: `layout-${key}-notes`,
      name: `${name} notes`,
      target: 'notes',
      regions: [{ kind: 'note', rect: n, style: body(style), visible: true }],
      showTranslationName: false,
      showVerseNumber: false,
      verseNumberStyle: 'hidden'
    })
  }
  return out
}

/** The four screen themes an older library has, as they shipped. */
const olderThemes = (): Theme[] => {
  const mk = (id: string, name: string, style: Partial<TextStyle>, textRect: Rect): Theme => ({
    id,
    name,
    system: true,
    active: true,
    background: id === 'theme-livestream' ? GREEN : NONE,
    textStyle: defaultTextStyle(style),
    layers: [],
    sampleText: 'Sing hallelujah oh my soul will sing',
    createdAt: 1,
    updatedAt: 1,
    textRect
  })
  const frame = { x: 80, y: 90, w: 1760, h: 820 }
  return [
    mk('theme-stage', 'Stage', { fontWeight: 700, lineHeight: 1.15 }, frame),
    mk('theme-back-screen', 'Back screen', { fontWeight: 700, lineHeight: 1.15 }, frame),
    mk(
      'theme-livestream',
      'Livestream',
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
    ),
    mk('theme-audience', 'Audience', { fontWeight: 700, verticalAlign: 'middle' }, { x: 100, y: 70, w: 1720, h: 450 })
  ]
}

/** A profile whose library the app wrote at `version`, with these fills. */
const olderProfile = (version: number, fillOf: (id: string) => Background | undefined): { userData: string; library: string } => {
  const userData = mkdtempSync(join(tmpdir(), 'as-e2e-nofill-'))
  const library = join(userData, 'library')
  mkdirSync(library, { recursive: true })
  const layouts = olderLayouts().map((l) => ({ ...l, background: fillOf(l.id) ?? l.background }))
  const themes = [...builtInThemes(), ...olderThemes()].map((t) => ({ ...t, background: fillOf(t.id) ?? t.background }))
  writeFileSync(join(library, 'layouts.json'), JSON.stringify({ version, records: layouts }))
  writeFileSync(join(library, 'themes.json'), JSON.stringify({ version: Math.min(version, 2), records: themes }))
  return { userData, library }
}

test('a new library ships them with no fill, none of them green', async () => {
  const h = await launch()
  try {
    const got = await fills(h)
    for (const l of defaultLayouts()) expect(got[l.id], l.id).toBe('none|')
    for (const id of [...RETIRED_LAYOUTS, ...RETIRED_THEMES]) expect(got[id], `${id} no longer ships`).toBeUndefined()
    expect(Object.values(got)).not.toContain('solid|#00b140')
  } finally {
    await h.close()
  }
})

test('an older library has them cleared once, and a theme the church changed is left alone', async () => {
  // The church's own fill for the audience's scripture theme, which must survive it being retired.
  const { userData, library } = olderProfile(1, (id) =>
    id === 'layout-audience-scripture' ? { type: 'solid', value: '#123456' } : OLD[id]
  )

  let h = await launch({ userData })
  try {
    const got = await fills(h)
    for (const id of CLEAR_LAYOUTS) expect(got[id], id).toBe('none|')
    expect(got['layout-audience-scripture'], 'the church’s own fill was overwritten').toBe('solid|#123456')
    // Nothing else of the old screens' was changed, so it is gone rather than cleared.
    for (const id of [...RETIRED_LAYOUTS, ...RETIRED_THEMES].filter((x) => x !== 'layout-audience-scripture')) {
      expect(got[id], `${id} was not retired`).toBeUndefined()
    }
    for (const l of defaultLayouts()) expect(got[l.id], l.id).toBe('none|')

    // The layouts are themes now, in the categories they ship in.
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    expect(snap.themes.find((t) => t.id === 'layout-scripture')?.categoryId).toBe('category-scripture')
    expect(snap.themes.find((t) => t.id === 'layout-audience-scripture')?.categoryId).toBe('category-scripture')
    // The church now picks the old black again on purpose; the next start keeps it.
    const notes = snap.themes.find((t) => t.id === 'layout-notes')!
    expect(notes.categoryId).toBe('category-notes')
    await invoke(h.page, 'library:saveTheme', { ...notes, background: BLACK })
  } finally {
    // The app alone: the harness's own close would delete the profile being restarted.
    await h.app.close()
  }
  // Themes moved on to the version that took the layouts in; the layouts' file is as it was, for a build from before.
  const themesFile = JSON.parse(readFileSync(join(library, 'themes.json'), 'utf8')) as { version: number }
  expect(themesFile.version).toBe(5)
  const layoutsFile = JSON.parse(readFileSync(join(library, 'layouts.json'), 'utf8')) as { version: number; records: DisplayLayout[] }
  expect(layoutsFile.version).toBe(1)
  expect(layoutsFile.records.find((l) => l.id === 'layout-notes')?.background).toEqual(BLACK)

  h = await launch({ userData })
  try {
    expect((await fills(h))['layout-notes'], 'a fill chosen after the change was cleared again').toBe('solid|#000000')
  } finally {
    await h.close()
  }
})

test('a library already past the scripture change is asked only about the notes theme', async () => {
  // Written at version 2: the scripture theme was cleared then, and this church chose the old gradient again since.
  const { userData } = olderProfile(2, (id) => (id === 'layout-scripture' || id === 'layout-notes' ? OLD[id] : undefined))
  const h = await launch({ userData })
  try {
    const got = await fills(h)
    expect(got['layout-scripture'], 'a choice made after the scripture change was undone').toBe(
      `gradient|${PRESET_BACKGROUNDS[4]}`
    )
    expect(got['layout-notes']).toBe('none|')
  } finally {
    await h.close()
  }
})
