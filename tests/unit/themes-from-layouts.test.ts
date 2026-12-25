/**
 * Verses and AI notes are set in themes (1.0.14): the scripture and AI notes
 * layouts a library had become themes with the same ids, once, and themes
 * are filed in categories the church names.
 *
 * What is pinned here:
 *
 *  - a layout as the theme it becomes: its boxes where its regions were, at
 *    the sizes they were drawn, a hidden region a box at no opacity, a note's
 *    label a Title box, a fade on change its words cross-fading;
 *  - what a layout said about how verses read goes to Settings › Bible & AI,
 *    from the one the screens used by default;
 *  - the theme a screen sets verses in: its own, the default, else the one
 *    that ships, never none;
 *  - a library from before: every layout a theme, a shipped one the church
 *    deleted left deleted, done once, layouts.json left for a downgrade;
 *  - categories: made, renamed (a taken name gets a number), deleted with
 *    their themes kept, System and My themes never deleted.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ServiceContext } from '../../src/main/context'
import { CANVAS, builtInThemes, defaultLayouts, defaultSettings, defaultTextStyle } from '@shared/defaults'
import type { DisplayLayout, Settings, Theme, ThemeCategory } from '@shared/types'
import {
  DEFAULT_NOTES_THEME_ID,
  DEFAULT_SCRIPTURE_THEME_ID,
  SCRIPTURE_THEME_IDS,
  builtInScriptureThemes,
  layoutRectToCanvas,
  layoutTheme,
  notesThemeOf,
  scriptureThemeOf,
  verseFormatIn,
  verseFormatOf
} from '@shared/scripture-themes'
import {
  MY_THEMES_CATEGORY_ID,
  NOTES_CATEGORY_ID,
  SCRIPTURE_CATEGORY_ID,
  SYSTEM_CATEGORY_ID,
  categoryOf,
  cleanCategoryName,
  freeCategoryName,
  themesByCategory,
  withFixed
} from '@shared/theme-categories'
import { mergeLayouts } from '../../src/main/services/layouts-to-themes'

vi.mock('electron', () => ({
  app: { getPath: () => '', getVersion: () => '0.0.0' },
  dialog: {},
  shell: {},
  nativeImage: {},
  BrowserWindow: class {},
  screen: { getAllDisplays: () => [], getPrimaryDisplay: () => null, on: () => undefined, removeListener: () => undefined }
}))
vi.stubGlobal('__APP_VERSION__', '0.0.0-test')

const { default: library } = await import('../../src/main/services/library')

const shipped = defaultLayouts()
const fullScreen = shipped.find((l) => l.id === 'layout-scripture')!
const notesBar = shipped.find((l) => l.id === 'layout-notes')!

/** A church's own lower third, with a hidden reference and no fade. */
const ownLayout = (over: Partial<DisplayLayout> = {}): DisplayLayout => ({
  ...structuredClone(fullScreen),
  id: 'my-lower',
  name: 'Our lower third',
  preset: 'custom',
  regions: [
    { kind: 'scripture', rect: { x: 5, y: 70, w: 90, h: 20 }, style: defaultTextStyle({ fontSize: 60, boxBackground: 'rgba(0,0,0,.5)' }), visible: true },
    { kind: 'reference', rect: { x: 5, y: 62, w: 40, h: 8 }, style: defaultTextStyle({ fontSize: null }), visible: false }
  ],
  fadeOnChange: false,
  showVerseNumber: false,
  showTranslationName: true,
  ...over
})

describe('a layout as the theme it becomes', () => {
  it('keeps its id, name and background, filed in Scripture, its verse in the Text box and its reference in one called Reference', () => {
    const t = layoutTheme(fullScreen, { system: true, now: 5 })
    expect(t).toMatchObject({ id: 'layout-scripture', name: 'Full screen', system: true, active: true, categoryId: SCRIPTURE_CATEGORY_ID })
    expect(t.background).toEqual(fullScreen.background)
    expect(t.textRect).toEqual(layoutRectToCanvas(fullScreen.regions[0]!.rect))
    expect(t.textRect).toEqual({ x: 115.2, y: 324, w: 1689.6, h: 432 })
    expect(t.textSlots).toHaveLength(1)
    const ref = t.textSlots![0]!
    expect(ref).toMatchObject({ id: 'layout-scripture-reference', name: 'Reference' })
    expect(ref.rect).toEqual(layoutRectToCanvas(fullScreen.regions[1]!.rect))
    // A region with no size of its own was fitted from a share of the screen: the reference's, as a number.
    expect(ref.style.fontSize).toBe(Math.round(CANVAS.height * 0.045))
    expect(ref.style.color).toBe(fullScreen.regions[1]!.style.color)
    // Verse to verse, the words cross-fade as the layout's did.
    expect(t.textMotion).toEqual({ change: 'fade' })
    expect(ref.motion).toEqual({ change: 'fade' })
  })

  it('keeps a hidden region as a box at no opacity, there to map, and a fill as it was drawn', () => {
    const t = layoutTheme(ownLayout())
    expect(t.system).toBe(false)
    expect(t.textStyle.fontSize).toBe(60)
    expect(t.textStyle.boxBackground).toBe('rgba(0,0,0,.5)')
    // A layout painted its fill as written; a theme's box multiplies it by Box opacity.
    expect(t.textStyle.boxOpacity).toBe(100)
    expect(t.textSlots![0]).toMatchObject({ name: 'Reference', opacity: 0 })
    // No fade on change: the words cut.
    expect(t.textMotion).toBeUndefined()
    expect(t.textSlots![0]!.motion).toBeUndefined()
  })

  it('gives a note its Text box, filed in AI notes, and a Title box over it when the layout showed what the note is', () => {
    const plain = layoutTheme(notesBar)
    expect(plain).toMatchObject({ id: 'layout-notes', categoryId: NOTES_CATEGORY_ID })
    expect(plain.textSlots).toEqual([])
    expect(plain.textStyle.fontSize).toBe(Math.round(CANVAS.height * 0.05))
    const labelled = layoutTheme({ ...notesBar, showNoteType: true })
    expect(labelled.textSlots).toHaveLength(1)
    const label = labelled.textSlots![0]!
    expect(label).toMatchObject({ name: 'Title', opacity: 0.6 })
    expect(label.style.textTransform).toBe('uppercase')
    // Above the note's box.
    expect(label.rect.y + label.rect.h).toBeLessThanOrEqual(labelled.textRect!.y)
  })

  it('says how verses read as the layout had it', () => {
    expect(verseFormatOf(fullScreen)).toEqual({ numbers: 'superscript', translation: true })
    expect(verseFormatOf({ showVerseNumber: false, verseNumberStyle: 'superscript', showTranslationName: true })).toEqual({ numbers: 'hidden', translation: true })
    expect(verseFormatOf({ showVerseNumber: true, verseNumberStyle: 'inline', showTranslationName: false })).toEqual({ numbers: 'inline', translation: false })
    expect(verseFormatIn(defaultSettings())).toEqual({ numbers: 'superscript', translation: true })
    expect(verseFormatIn({ bible: { general: { verseNumbers: 'sideways', showTranslation: 'yes' } } })).toEqual({ numbers: 'superscript', translation: true })
  })
})

describe('making themes of a library’s layouts', () => {
  it('makes each a theme with its id, a shipped one built in, and leaves a theme that has the id', () => {
    const taken: Theme = { ...builtInThemes()[0]!, id: 'my-lower', name: 'Already a theme' }
    const merged = mergeLayouts({ themes: [taken], layouts: [fullScreen, ownLayout(), notesBar], settings: defaultSettings(), now: 1 })
    expect(merged.converted).toEqual(['layout-scripture', 'layout-notes'])
    expect(merged.skipped).toEqual(['my-lower'])
    expect(merged.themes.find((t) => t.id === 'my-lower')!.name).toBe('Already a theme')
    expect(merged.themes.find((t) => t.id === 'layout-scripture')!.system).toBe(true)
  })

  it('takes how verses read from the scripture layout the screens used by default, and only when it differs', () => {
    const settings = defaultSettings()
    settings.display.scriptureLayoutId = 'my-lower'
    expect(mergeLayouts({ themes: [], layouts: [fullScreen, ownLayout()], settings }).verseFormat).toEqual({ numbers: 'hidden', translation: true })
    // With none named, the first scripture layout's.
    expect(mergeLayouts({ themes: [], layouts: [fullScreen, ownLayout()], settings: defaultSettings() }).verseFormat).toBeNull()
    expect(mergeLayouts({ themes: [], layouts: [], settings }).verseFormat).toBeNull()
  })
})

describe('the theme a screen sets verses and notes in', () => {
  const lower = builtInScriptureThemes(0).find((t) => t.id === 'layout-scripture-lower-third')!
  const own = layoutTheme(ownLayout())

  it('is the screen’s own, else the default, else the one that ships', () => {
    const themes = [lower, own]
    expect(scriptureThemeOf(themes, 'my-lower', 'layout-scripture-lower-third').id).toBe('my-lower')
    expect(scriptureThemeOf(themes, null, 'layout-scripture-lower-third').id).toBe('layout-scripture-lower-third')
    expect(scriptureThemeOf(themes, 'gone', null).id).toBe(DEFAULT_SCRIPTURE_THEME_ID)
    expect(notesThemeOf([], null, null).id).toBe(DEFAULT_NOTES_THEME_ID)
    // Looked up by id, as the main process has them.
    expect(scriptureThemeOf((id) => (id === 'my-lower' ? own : undefined), 'my-lower').id).toBe('my-lower')
  })

  it('ships one for every layout that shipped, filed in Scripture or AI notes', () => {
    const themes = builtInScriptureThemes(0)
    expect(themes.map((t) => t.id)).toEqual(shipped.map((l) => l.id))
    expect([...SCRIPTURE_THEME_IDS]).toEqual(shipped.map((l) => l.id))
    for (const t of themes) expect(t.system, t.id).toBe(true)
    expect(new Set(themes.map((t) => t.categoryId))).toEqual(new Set([SCRIPTURE_CATEGORY_ID, NOTES_CATEGORY_ID]))
  })
})

describe('categories', () => {
  const cat = (id: string, name: string): ThemeCategory => ({ id, name, createdAt: 0, updatedAt: 0 })
  const theme = (id: string, over: Partial<Theme> = {}): Theme => ({ ...builtInThemes()[0]!, id, name: id, system: false, ...over })

  it('files a theme in its own while it exists, else where it started: System for one that ships, My themes for the church’s', () => {
    const cats = [cat('xmas', 'Christmas')]
    expect(categoryOf(theme('a', { categoryId: 'xmas' }), cats)).toBe('xmas')
    expect(categoryOf(theme('a', { categoryId: 'gone' }), cats)).toBe(MY_THEMES_CATEGORY_ID)
    expect(categoryOf(theme('a', { system: true }), cats)).toBe(SYSTEM_CATEGORY_ID)
  })

  it('lists every category with its themes, System and My themes always among them', () => {
    const groups = themesByCategory([theme('a'), theme('b', { categoryId: 'xmas' }), theme('c', { system: true })], [cat('xmas', 'Christmas')])
    expect(groups.map((g) => [g.category.name, g.themes.map((t) => t.id)])).toEqual([
      ['System', ['c']],
      ['My themes', ['a']],
      ['Christmas', ['b']]
    ])
    expect(withFixed([]).map((c) => c.id)).toEqual([SYSTEM_CATEGORY_ID, MY_THEMES_CATEGORY_ID])
  })

  it('tidies a name, and numbers one already taken', () => {
    expect(cleanCategoryName('  Christmas \n 2026 ')).toBe('Christmas 2026')
    expect(cleanCategoryName(7)).toBe('')
    expect(freeCategoryName([cat('a', 'Christmas')], 'christmas')).toBe('christmas 2')
    expect(freeCategoryName([cat('a', 'Christmas'), cat('b', 'Christmas 2')], 'Christmas')).toBe('Christmas 3')
    expect(freeCategoryName([], '   ')).toBe('New category')
  })
})

/* ------------------------------------------------- through the library */

type Handler = (...args: unknown[]) => unknown

const apply = (settings: Settings, patch: unknown): void => {
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    const section = (settings as unknown as Record<string, unknown>)[key]
    if (section && typeof section === 'object' && value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const inner = (section as Record<string, unknown>)[k]
        if (inner && typeof inner === 'object' && v && typeof v === 'object' && !Array.isArray(v)) Object.assign(inner, v)
        else (section as Record<string, unknown>)[k] = v
      }
    }
  }
}

const startLibrary = async (dir: string, settings: Settings): Promise<{ call: <T = unknown>(key: string, ...args: unknown[]) => Promise<T> }> => {
  const handlers = new Map<string, Handler>()
  await library.register({
    paths: { root: dir, library: dir },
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
    call: async <T,>(key: string, ...args: unknown[]): Promise<T> => {
      const fn = handlers.get(key)
      if (!fn) throw new Error(`no handler for ${key}`)
      return (await fn(...args)) as T
    }
  }
}

interface Snapshot {
  themes: Theme[]
  themeCategories: ThemeCategory[]
}

describe('a library from before verses were set in themes', () => {
  let dir = ''
  const settings = defaultSettings()
  settings.display.scriptureLayoutId = 'my-lower'
  const layoutsFile = (): string => readFileSync(join(dir, 'layouts.json'), 'utf8')
  let layoutsBefore = ''

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'autosermon-layout-themes-'))
    writeFileSync(join(dir, 'themes.json'), JSON.stringify({ version: 4, records: builtInThemes() }))
    // The church restyled Full screen, made its own lower third, and deleted the shipped Upper half.
    const restyled = { ...structuredClone(fullScreen), name: 'Our full screen' }
    const kept = shipped.filter((l) => l.id !== 'layout-scripture' && l.id !== 'layout-scripture-upper-half')
    layoutsBefore = JSON.stringify({ version: 4, records: [restyled, ownLayout(), ...kept], removed: ['layout-scripture-upper-half'] })
    writeFileSync(join(dir, 'layouts.json'), layoutsBefore)
  })
  afterAll(async () => {
    await library.dispose?.()
    rmSync(dir, { recursive: true, force: true })
  })

  it('makes every layout a theme with its id, keeps a deleted one deleted, and takes how verses read from the default', async () => {
    const lib = await startLibrary(dir, settings)
    const { themes, themeCategories } = await lib.call<Snapshot>('library:snapshot')
    const own = themes.find((t) => t.id === 'my-lower')!
    expect(own).toMatchObject({ name: 'Our lower third', system: false, categoryId: SCRIPTURE_CATEGORY_ID })
    expect(themes.find((t) => t.id === 'layout-scripture')).toMatchObject({ name: 'Our full screen', system: true })
    expect(themes.some((t) => t.id === 'layout-scripture-upper-half'), 'the deleted layout came back').toBe(false)
    for (const t of builtInThemes()) expect(themes.some((x) => x.id === t.id), t.id).toBe(true)
    // The categories that ship.
    expect(themeCategories.map((c) => c.id)).toEqual([SYSTEM_CATEGORY_ID, MY_THEMES_CATEGORY_ID, SCRIPTURE_CATEGORY_ID, NOTES_CATEGORY_ID])
    // The default scripture layout hid its numbers: every screen does now.
    expect(settings.bible.general.verseNumbers).toBe('hidden')
    expect(settings.bible.general.showTranslation).toBe(true)
    // The screens that named it find its theme.
    expect(scriptureThemeOf(themes, null, settings.display.scriptureLayoutId).id).toBe('my-lower')

    await library.dispose?.()
    const written = JSON.parse(readFileSync(join(dir, 'themes.json'), 'utf8')) as { version: number; removed?: string[] }
    expect(written.version).toBe(5)
    expect(written.removed).toContain('layout-scripture-upper-half')
    expect(existsSync(join(dir, 'theme-categories.json'))).toBe(true)
    // Left as it was, for a build from before.
    expect(layoutsFile()).toBe(layoutsBefore)
  })

  it('does it once: a converted theme deleted since stays deleted, and nothing is converted again', async () => {
    let lib = await startLibrary(dir, settings)
    await lib.call('library:deleteTheme', 'my-lower')
    await library.dispose?.()
    lib = await startLibrary(dir, settings)
    const { themes } = await lib.call<Snapshot>('library:snapshot')
    expect(themes.some((t) => t.id === 'my-lower')).toBe(false)
    expect(themes.filter((t) => t.id === 'layout-scripture')).toHaveLength(1)
    await library.dispose?.()
  })

  it('makes, renames and deletes categories, and a deleted one’s themes go back where they started', async () => {
    const lib = await startLibrary(dir, settings)
    const made = await lib.call<ThemeCategory>('library:saveThemeCategory', { id: 'xmas', name: '  Christmas ', createdAt: 0, updatedAt: 0 })
    expect(made.name).toBe('Christmas')
    // A taken name gets a number, whatever its case.
    const twin = await lib.call<ThemeCategory>('library:saveThemeCategory', { id: 'xmas-2', name: 'christmas', createdAt: 0, updatedAt: 0 })
    expect(twin.name).toBe('christmas 2')
    await expect(lib.call('library:saveThemeCategory', { id: 'blank', name: '   ', createdAt: 0, updatedAt: 0 })).rejects.toThrow()

    const ours = { ...builtInThemes()[0]!, id: 'carols', name: 'Carols', system: false, categoryId: 'xmas' }
    await lib.call('library:saveTheme', ours)
    const shippedIn = { ...(await lib.call<Snapshot>('library:snapshot')).themes.find((t) => t.id === 'layout-notes')!, categoryId: 'xmas' }
    await lib.call('library:saveTheme', shippedIn)
    await lib.call('library:deleteThemeCategory', 'xmas')
    const after = await lib.call<Snapshot>('library:snapshot')
    expect(after.themeCategories.some((c) => c.id === 'xmas')).toBe(false)
    const carols = after.themes.find((t) => t.id === 'carols')!
    expect(carols.categoryId ?? null).toBeNull()
    expect(categoryOf(carols, after.themeCategories)).toBe(MY_THEMES_CATEGORY_ID)
    expect(categoryOf(after.themes.find((t) => t.id === 'layout-notes')!, after.themeCategories)).toBe(SYSTEM_CATEGORY_ID)

    // System and My themes stay; they can be renamed.
    await expect(lib.call('library:deleteThemeCategory', SYSTEM_CATEGORY_ID)).rejects.toThrow(/cannot be deleted/)
    await expect(lib.call('library:deleteThemeCategory', MY_THEMES_CATEGORY_ID)).rejects.toThrow(/cannot be deleted/)
    const renamed = await lib.call<ThemeCategory>('library:saveThemeCategory', { ...after.themeCategories.find((c) => c.id === MY_THEMES_CATEGORY_ID)!, name: 'Ours' })
    expect(renamed).toMatchObject({ id: MY_THEMES_CATEGORY_ID, name: 'Ours', system: true })
    await library.dispose?.()

    // Kept on disk.
    const lib2 = await startLibrary(dir, settings)
    const again = await lib2.call<Snapshot>('library:snapshot')
    expect(again.themeCategories.find((c) => c.id === MY_THEMES_CATEGORY_ID)?.name).toBe('Ours')
    expect(again.themeCategories.find((c) => c.id === 'xmas-2')?.name).toBe('christmas 2')
    await library.dispose?.()
  })
})
