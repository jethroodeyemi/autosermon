/**
 * The clears moved to ProPresenter's function keys (13 Dec): settings
 * migration 5 moves a church's saved clear keys that are still the ones that
 * shipped, and leaves the ones it chose.
 */
import { describe, expect, it } from 'vitest'
import { migrateSettings } from '../../src/main/services/settings'
import { DEFAULT_HOTKEYS, defaultSettings } from '../../src/shared/defaults'

/** The clears' keys as 1.0.11 shipped them. */
const SHIPPED: Record<string, string> = {
  clearOutput: 'Shift+X',
  clearSlideLayer: 'Shift+C',
  clearMediaLayer: 'Shift+M',
  clearPropsLayer: 'Shift+P',
  clearAudioLayer: 'Shift+U',
  clearMessagesLayer: 'Shift+E'
}

/** A 1.0.11 settings file's shortcuts, with `over` changed by the church. */
const savedHotkeys = (over: Record<string, { key: string; enabled: boolean }> = {}): Record<string, { key: string; enabled: boolean }> => ({
  ...structuredClone(DEFAULT_HOTKEYS),
  ...Object.fromEntries(Object.entries(SHIPPED).map(([id, key]) => [id, { key, enabled: true }])),
  ...over
})

type Keys = Record<string, { key: string; enabled: boolean }>
const migrated = (data: Record<string, unknown>): Keys => migrateSettings(data).hotkeys as Keys

describe('settings migration 5: the clears on the function keys', () => {
  it('moves the keys that shipped to F1 to F6, each on or off as it was', () => {
    const keys = migrated({ version: 5, hotkeys: savedHotkeys({ clearPropsLayer: { key: 'Shift+P', enabled: false } }) })
    expect(keys.clearOutput).toEqual({ key: 'F1', enabled: true })
    expect(keys.clearSlideLayer).toEqual({ key: 'F2', enabled: true })
    expect(keys.clearMediaLayer).toEqual({ key: 'F3', enabled: true })
    expect(keys.clearPropsLayer).toEqual({ key: 'F4', enabled: false })
    expect(keys.clearAudioLayer).toEqual({ key: 'F5', enabled: true })
    expect(keys.clearMessagesLayer).toEqual({ key: 'F6', enabled: true })
    // The rest are as they were.
    expect(keys.clearVideoInputLayer).toEqual(DEFAULT_HOTKEYS.clearVideoInputLayer)
    expect(keys.stageGoNext).toEqual(DEFAULT_HOTKEYS.stageGoNext)
  })

  it('keeps a key the church chose, and one whose function key the church gave to something else', () => {
    const keys = migrated({
      version: 5,
      hotkeys: savedHotkeys({ clearSlideLayer: { key: 'Shift+J', enabled: true }, quickTimer: { key: 'F3', enabled: true } }),
      songs: { groups: [{ name: 'Chorus', color: '#fff', key: 'F5', enabled: true }] }
    })
    expect(keys.clearSlideLayer.key).toBe('Shift+J')
    // F3 is the church's quick timer, F5 its chorus: those two clears keep their letters.
    expect(keys.clearMediaLayer.key).toBe('Shift+M')
    expect(keys.clearAudioLayer.key).toBe('Shift+U')
    expect(keys.quickTimer.key).toBe('F3')
    expect(keys.clearOutput.key).toBe('F1')
    expect(keys.clearMessagesLayer.key).toBe('F6')
  })

  it('leaves a file already on this version, and one with no shortcuts, alone', () => {
    const now = defaultSettings().version
    expect(now).toBeGreaterThan(5)
    expect(migrated({ version: now, hotkeys: savedHotkeys() }).clearOutput.key).toBe('Shift+X')
    expect(migrateSettings({ version: 5 }).hotkeys).toBeUndefined()
  })
})
