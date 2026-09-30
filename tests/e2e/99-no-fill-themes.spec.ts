/**
 * The packaged scripture and AI notes themes, and the Stage, Back screen and
 * Audience slide themes, ship with no fill: a background from the media dock
 * shows behind them. The livestream's keep their chroma green, which is keyed
 * out.
 *
 * A library written before holds the fills they shipped with. Those are
 * cleared once, when the library is next opened, and only where the fill is
 * still exactly the one that shipped: a theme the church changed stays as it
 * is. The notes themes came a version after the scripture ones, so a library
 * already past the first is asked only about those.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { Background, DisplayLayout, Theme } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { PRESET_BACKGROUNDS, builtInThemes, defaultLayouts } from '../../src/shared/defaults'

const CLEAR_LAYOUTS = [
  'layout-scripture',
  'layout-stage-scripture',
  'layout-back-scripture',
  'layout-audience-scripture',
  'layout-notes',
  'layout-stage-notes',
  'layout-back-notes',
  'layout-audience-notes'
]
const CLEAR_THEMES = ['theme-stage', 'theme-back-screen', 'theme-audience']
const BLACK: Background = { type: 'solid', value: '#000000' }

/** Each theme's and layout's fill, as "type|value". */
const fills = async (h: Harness): Promise<Record<string, string>> => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const out: Record<string, string> = {}
  for (const l of snap.layouts) out[l.id] = `${l.background.type}|${l.background.value ?? ''}`
  for (const t of snap.themes) out[t.id] = `${t.background.type}|${t.background.value ?? ''}`
  return out
}

/** The fills that shipped before 30 Sep 2026, by id. */
const OLD: Record<string, Background> = {
  'layout-scripture': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'layout-stage-scripture': BLACK,
  'layout-back-scripture': BLACK,
  'layout-audience-scripture': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'layout-notes': BLACK,
  'layout-stage-notes': BLACK,
  'layout-back-notes': BLACK,
  'layout-audience-notes': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
  'theme-stage': BLACK,
  'theme-back-screen': BLACK,
  'theme-audience': { type: 'gradient', value: PRESET_BACKGROUNDS[0] }
}

/** A profile whose library the app wrote at `version`, with these fills. */
const olderProfile = (version: number, fillOf: (id: string) => Background | undefined): { userData: string; library: string } => {
  const userData = mkdtempSync(join(tmpdir(), 'as-e2e-nofill-'))
  const library = join(userData, 'library')
  mkdirSync(library, { recursive: true })
  const layouts: DisplayLayout[] = defaultLayouts().map((l) => ({ ...l, background: fillOf(l.id) ?? l.background }))
  const themes: Theme[] = builtInThemes().map((t) => ({ ...t, background: fillOf(t.id) ?? t.background }))
  writeFileSync(join(library, 'layouts.json'), JSON.stringify({ version, records: layouts }))
  writeFileSync(join(library, 'themes.json'), JSON.stringify({ version: Math.min(version, 2), records: themes }))
  return { userData, library }
}

test('a new library ships them with no fill, and the livestream keeps its green', async () => {
  const h = await launch()
  try {
    const got = await fills(h)
    for (const id of [...CLEAR_LAYOUTS, ...CLEAR_THEMES]) expect(got[id], id).toBe('none|')
    expect(got['layout-livestream-scripture']).toBe('solid|#00b140')
    expect(got['layout-livestream-notes']).toBe('solid|#00b140')
    expect(got['theme-livestream']).toBe('solid|#00b140')
  } finally {
    await h.close()
  }
})

test('an older library has them cleared once, and a theme the church changed is left alone', async () => {
  // The church's own choice for the audience's scripture, which must survive.
  const { userData, library } = olderProfile(1, (id) =>
    id === 'layout-audience-scripture' ? { type: 'solid', value: '#123456' } : OLD[id]
  )

  let h = await launch({ userData })
  try {
    const got = await fills(h)
    for (const id of [...CLEAR_LAYOUTS, ...CLEAR_THEMES].filter((x) => x !== 'layout-audience-scripture')) {
      expect(got[id], id).toBe('none|')
    }
    expect(got['layout-audience-scripture'], 'the church’s own fill was overwritten').toBe('solid|#123456')
    expect(got['layout-livestream-scripture']).toBe('solid|#00b140')

    // The church now picks black again on purpose; the next start keeps it.
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const stage = snap.layouts.find((l) => l.id === 'layout-stage-scripture')!
    await invoke(h.page, 'library:saveLayout', { ...stage, background: BLACK })
  } finally {
    // The app alone: the harness's own close would delete the profile being restarted.
    await h.app.close()
  }
  const written = JSON.parse(readFileSync(join(library, 'layouts.json'), 'utf8')) as { version: number }
  expect(written.version).toBe(3)

  h = await launch({ userData })
  try {
    expect((await fills(h))['layout-stage-scripture'], 'a fill chosen after the change was cleared again').toBe('solid|#000000')
  } finally {
    await h.close()
  }
})

test('a library already past the scripture change is asked only about the notes themes', async () => {
  // Written at version 2: the scripture themes were cleared then, and this church set the stage's back to black since.
  const { userData } = olderProfile(2, (id) =>
    id === 'layout-stage-scripture' ? BLACK : id.endsWith('-notes') ? OLD[id] : undefined
  )
  const h = await launch({ userData })
  try {
    const got = await fills(h)
    expect(got['layout-stage-scripture'], 'a choice made after the scripture change was undone').toBe('solid|#000000')
    for (const id of ['layout-notes', 'layout-stage-notes', 'layout-back-notes', 'layout-audience-notes']) {
      expect(got[id], id).toBe('none|')
    }
    expect(got['layout-livestream-notes']).toBe('solid|#00b140')
  } finally {
    await h.close()
  }
})
