/**
 * A verse's trip from the room to the screens, measured where it lands.
 *
 * The preacher asked for a called verse to be up within a second. Song slides
 * carry their own room-to-screen time on the director's state; a verse goes up
 * from the renderer, and every one was recorded with whatever the last song
 * slide had measured. So the program measures it, from the `heardAt` the
 * detector stamped on the words that raised it.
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
  const services: Record<string, unknown> = {}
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

const verse = {
  type: 'scripture',
  ref: 'Romans 8:1',
  translation: 'KJV',
  verses: [{ text: 'There is therefore now no condemnation' }]
} as never

describe('a verse the app put up', () => {
  it('carries how long it took from the room, and by which path', () => {
    const screens = start()
    screens.show(verse, { rank: 'verse', heardAt: Date.now() - 700, settled: false })
    const state = screens.state()
    expect(state.shownLagMs).toBeGreaterThanOrEqual(700)
    expect(state.shownLagMs).toBeLessThan(2_000)
    expect(state.shownSettled).toBe(false)
  })

  it('does not lend its figure to whatever is put up next', () => {
    const screens = start()
    screens.show(verse, { rank: 'verse', heardAt: Date.now() - 700, settled: true })
    screens.releaseHold()
    screens.show({ type: 'message', text: 'Offering now' } as never)
    expect(screens.state().shownLagMs).toBeNull()
    expect(screens.state().shownSettled).toBeNull()
  })
})
