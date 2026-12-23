/**
 * A settings change reaches the screens only when it touches what they show.
 * A hotkey or a page's layout changed used to send the whole program to every
 * window and phone again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { Settings } from '../../src/shared/types'
import { defaultSettings } from '@shared/defaults'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  return {
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { default: program } = await import('../../src/main/services/program')

let settings: Settings
let changed: (next: Settings) => void = () => undefined
/** How many times the program went out to the windows. */
let sent = 0

beforeEach(() => {
  settings = defaultSettings()
  changed = () => undefined
  program.register({
    settings: () => settings,
    onSettingsChanged: (listener: (next: Settings) => void) => {
      changed = listener
      return () => undefined
    },
    handle: () => undefined,
    emit: (event: { type: string }) => {
      if (event.type === 'program:state') sent += 1
    },
    toast: vi.fn(),
    patchSettings: vi.fn(async () => settings),
    services: {}
  } as unknown as ServiceContext)
  sent = 0
})

const change = (next: Settings): void => {
  settings = next
  changed(next)
}

describe('a settings change', () => {
  it('elsewhere in the settings sends nothing', () => {
    change({ ...settings, ui: { ...settings.ui, thumbWidth: settings.ui.thumbWidth + 10 } })
    expect(sent).toBe(0)
  })

  it('to what the screens show is sent, once', () => {
    const general = { ...settings.bible.general, showTranslation: !settings.bible.general.showTranslation }
    change({ ...settings, bible: { ...settings.bible, general } })
    expect(sent).toBe(1)
    change({ ...settings, ui: { ...settings.ui, thumbWidth: settings.ui.thumbWidth + 10 } })
    expect(sent).toBe(1)
  })
})
