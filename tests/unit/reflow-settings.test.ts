/**
 * The reflow editor's two sizes, kept in Settings as the deck's Size is
 * (ui.reflowTextSize, ui.reflowThumbWidth): a file from before they existed
 * gains them at their defaults, a size out of the sliders' range is brought
 * back within it, and one set is kept on disk. set_setting knows both.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  dialog: {},
  safeStorage: { isEncryptionAvailable: () => false }
}))

import { initSettings } from '../../src/main/services/settings'
import { REFLOW_SIZES, defaultSettings } from '../../src/shared/defaults'
import { SETTINGS_GUIDE } from '../../src/main/services/ai/actions/settings-guide'

const root = mkdtempSync(join(tmpdir(), 'as-reflow-settings-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const newProfile = (file?: Record<string, unknown>) => {
  const dir = mkdtempSync(join(root, 'p-'))
  const paths = {
    root: dir,
    library: join(dir, 'library'),
    media: join(dir, 'media'),
    bibles: join(dir, 'bibles'),
    transcripts: join(dir, 'transcripts'),
    recordings: join(dir, 'recordings'),
    trash: join(dir, 'trash'),
    models: join(dir, 'models'),
    logs: join(dir, 'logs'),
    settingsFile: join(dir, 'settings.json')
  }
  for (const d of Object.values(paths)) if (!d.endsWith('.json')) mkdirSync(d, { recursive: true })
  if (file) writeFileSync(paths.settingsFile, JSON.stringify(file))
  return paths
}

describe('the reflow editor’s sizes', () => {
  it('start at their defaults, inside the sliders’ range', () => {
    const { ui } = defaultSettings()
    expect(ui.reflowTextSize).toBe(REFLOW_SIZES.textSize.default)
    expect(ui.reflowThumbWidth).toBe(REFLOW_SIZES.thumbWidth.default)
    for (const r of [REFLOW_SIZES.textSize, REFLOW_SIZES.thumbWidth]) {
      expect(r.default).toBeGreaterThanOrEqual(r.min)
      expect(r.default).toBeLessThanOrEqual(r.max)
    }
  })

  it('are added to a file written before they existed, its own settings kept', async () => {
    const paths = newProfile({ version: 5, ui: { theme: 'light', thumbWidth: 300, view: 'list' } })
    const store = await initSettings(paths)
    expect(store.get().ui).toMatchObject({
      theme: 'light',
      thumbWidth: 300,
      view: 'list',
      reflowTextSize: REFLOW_SIZES.textSize.default,
      reflowThumbWidth: REFLOW_SIZES.thumbWidth.default
    })
    await store.flush()
  })

  it('are kept within the sliders’ ends, whatever wrote them', async () => {
    const store = await initSettings(newProfile({ version: 5, ui: { reflowTextSize: 400, reflowThumbWidth: -5 } }))
    expect(store.get().ui.reflowTextSize).toBe(REFLOW_SIZES.textSize.max)
    expect(store.get().ui.reflowThumbWidth).toBe(REFLOW_SIZES.thumbWidth.min)
    // Not a number at all: the default.
    const patched = await store.patch({ ui: { reflowTextSize: 'large' as unknown as number } })
    expect(patched.ui.reflowTextSize).toBe(REFLOW_SIZES.textSize.default)
    await store.flush()
  })

  it('are written to disk once set', async () => {
    const paths = newProfile()
    const store = await initSettings(paths)
    await store.patch({ ui: { reflowTextSize: 24, reflowThumbWidth: 320 } })
    await store.flush()
    const onDisk = JSON.parse(readFileSync(paths.settingsFile, 'utf8'))
    expect(onDisk.ui).toMatchObject({ reflowTextSize: 24, reflowThumbWidth: 320 })
  })

  it('can be set by the assistant, within the same ends', () => {
    expect(SETTINGS_GUIDE['ui.reflowTextSize']).toMatchObject({ min: REFLOW_SIZES.textSize.min, max: REFLOW_SIZES.textSize.max })
    expect(SETTINGS_GUIDE['ui.reflowThumbWidth']).toMatchObject({ min: REFLOW_SIZES.thumbWidth.min, max: REFLOW_SIZES.thumbWidth.max })
  })
})
