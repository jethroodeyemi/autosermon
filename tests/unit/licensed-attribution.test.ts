/**
 * A licensed translation is shown with its abbreviation on every output.
 *
 * The program service decides it from the translation store — no caller can
 * switch it off, not a LAN client and not a sync peer — and a caller may only
 * switch it on, which is how a peer's licensed verse keeps its attribution on
 * a computer that does not have that translation installed.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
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

type Screens = NonNullable<ServiceContext['services']['program']>

const start = (): Screens => {
  const services: Record<string, unknown> = {
    bible: { isLicensed: (translation: string) => translation === 'TST' }
  }
  const settings = defaultSettings()
  program.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: () => undefined,
    emit: () => undefined,
    toast: () => undefined,
    patchSettings: async () => settings,
    services
  } as unknown as ServiceContext)
  return services.program as Screens
}

const verse = (translation: string, licensed?: boolean): never =>
  ({
    type: 'scripture',
    ref: 'John 3:16',
    translation,
    verses: [{ text: 'For God so loved the world', verse: 16, translation }],
    ...(licensed === undefined ? {} : { licensed })
  }) as never

const shown = (screens: Screens): Record<string, unknown> => screens.state().content as unknown as Record<string, unknown>

describe('the licensed flag on scripture', () => {
  it('is set for a licensed translation, whatever the caller sent', () => {
    const screens = start()
    screens.show(verse('TST'))
    expect(shown(screens).licensed).toBe(true)
    screens.show(verse('TST', false))
    expect(shown(screens).licensed, 'a caller cannot switch the attribution off').toBe(true)
  })

  it('is absent for an open translation, and kept when a peer sends it on', () => {
    const screens = start()
    screens.show(verse('KJV'))
    expect(shown(screens).licensed).toBeUndefined()
    screens.show(verse('NIV', true))
    expect(shown(screens).licensed).toBe(true)
  })
})
