/**
 * The packaged scripture themes, and the Stage, Back screen and Audience slide
 * themes, ship with no fill: a background from the media dock shows behind
 * them. The livestream's keep their chroma green, which is keyed out.
 *
 * A library written before holds the fills they shipped with. Those are
 * cleared once, when the library is next opened, and only where the fill is
 * still exactly the one that shipped: a theme the church changed stays as it is.
 */
import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { invoke, launch, type Harness } from './helpers'
import type { DisplayLayout, Theme } from '../../src/shared/types'
import type { LibrarySnapshot } from '../../src/shared/ipc'
import { PRESET_BACKGROUNDS, builtInThemes, defaultLayouts } from '../../src/shared/defaults'

const CLEAR = ['layout-scripture', 'layout-stage-scripture', 'layout-back-scripture', 'layout-audience-scripture']
const CLEAR_THEMES = ['theme-stage', 'theme-back-screen', 'theme-audience']

const fills = async (h: Harness): Promise<Record<string, string>> => {
  const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
  const out: Record<string, string> = {}
  for (const l of snap.layouts) out[l.id] = `${l.background.type}|${l.background.value ?? ''}`
  for (const t of snap.themes) out[t.id] = `${t.background.type}|${t.background.value ?? ''}`
  return out
}

test('a new library ships them with no fill, and the livestream keeps its green', async () => {
  const h = await launch()
  try {
    const got = await fills(h)
    for (const id of [...CLEAR, ...CLEAR_THEMES]) expect(got[id], id).toBe('none|')
    expect(got['layout-livestream-scripture']).toBe('solid|#00b140')
    expect(got['theme-livestream']).toBe('solid|#00b140')
    // AI notes themes are not scripture themes, and keep theirs.
    expect(got['layout-stage-notes']).toBe('solid|#000000')
  } finally {
    await h.close()
  }
})

test('an older library has them cleared once, and a theme the church changed is left alone', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'as-e2e-nofill-'))
  const library = join(userData, 'library')
  mkdirSync(library, { recursive: true })

  // The library as the app wrote it before: version 1, the fills that shipped.
  const shipped: Record<string, { type: string; value: string }> = {
    'layout-scripture': { type: 'gradient', value: PRESET_BACKGROUNDS[4] },
    'layout-stage-scripture': { type: 'solid', value: '#000000' },
    'layout-back-scripture': { type: 'solid', value: '#000000' },
    // The church's own choice for the audience, which must survive.
    'layout-audience-scripture': { type: 'solid', value: '#123456' }
  }
  const layouts: DisplayLayout[] = defaultLayouts().map((l) => (shipped[l.id] ? { ...l, background: shipped[l.id] } : l))
  const themes: Theme[] = builtInThemes().map((t) =>
    t.id === 'theme-stage' || t.id === 'theme-back-screen'
      ? { ...t, background: { type: 'solid', value: '#000000' } }
      : t.id === 'theme-audience'
        ? { ...t, background: { type: 'gradient', value: PRESET_BACKGROUNDS[0] } }
        : t
  )
  writeFileSync(join(library, 'layouts.json'), JSON.stringify({ version: 1, records: layouts }))
  writeFileSync(join(library, 'themes.json'), JSON.stringify({ version: 1, records: themes }))

  let h = await launch({ userData })
  try {
    const got = await fills(h)
    for (const id of ['layout-scripture', 'layout-stage-scripture', 'layout-back-scripture', ...CLEAR_THEMES]) {
      expect(got[id], id).toBe('none|')
    }
    expect(got['layout-audience-scripture'], 'the church’s own fill was overwritten').toBe('solid|#123456')
    expect(got['layout-livestream-scripture']).toBe('solid|#00b140')

    // The church now picks black again on purpose; the next start keeps it.
    const snap = await invoke<LibrarySnapshot>(h.page, 'library:snapshot')
    const stage = snap.layouts.find((l) => l.id === 'layout-stage-scripture')!
    await invoke(h.page, 'library:saveLayout', { ...stage, background: { type: 'solid', value: '#000000' } })
  } finally {
    // The app alone: the harness's own close would delete the profile being restarted.
    await h.app.close()
  }
  const written = JSON.parse(readFileSync(join(library, 'layouts.json'), 'utf8')) as { version: number }
  expect(written.version).toBe(2)

  h = await launch({ userData })
  try {
    expect((await fills(h))['layout-stage-scripture'], 'a fill chosen after the change was cleared again').toBe('solid|#000000')
  } finally {
    await h.close()
  }
})
