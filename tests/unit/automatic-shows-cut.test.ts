/**
 * What the app puts up by itself cuts in; what an operator puts up keeps its
 * transition.
 *
 * A song slide or a verse raised from what was heard is judged by how soon the
 * congregation can read it after the words were said, and the target is under
 * a second. The 220 ms fade every slide carried by default spent a fifth of
 * that before the text was fully there.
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

const slide = (transition: { kind: string; duration: number }): never =>
  ({
    type: 'slide',
    itemId: 'song-1',
    slideIndex: 0,
    slide: {
      id: 's1',
      kind: 'text',
      background: { type: 'solid', value: '#000' },
      layers: [],
      transition
    }
  }) as never

const verse = {
  type: 'scripture',
  ref: 'Romans 8:1',
  translation: 'KJV',
  verses: [{ text: 'There is therefore now no condemnation' }]
} as never

const CUT = { kind: 'none', duration: 0 }

describe('how a show arrives on the screens', () => {
  it('cuts a song slide the director put up, whatever the slide was designed with', () => {
    const screens = start()
    screens.show(slide({ kind: 'fade', duration: 220 }), { rank: 'slide', heardAt: Date.now() - 400, settled: true })
    expect(screens.state().transition).toEqual(CUT)
  })

  it('cuts a verse the app raised from what it heard', () => {
    const screens = start()
    screens.releaseHold()
    screens.show(verse, { rank: 'verse', heardAt: Date.now() - 600, settled: false })
    expect(screens.state().transition).toEqual(CUT)
  })

  it("keeps an operator's slide transition", () => {
    const screens = start()
    screens.releaseHold()
    screens.show(slide({ kind: 'zoom', duration: 400 }))
    expect(screens.state().transition).toEqual({ kind: 'zoom', duration: 400 })
  })

  // An operator's verse or message carries no transition of its own, and used to
  // inherit whatever was last set, which would now be the app's cut.
  it("gives an operator's verse the program's fade after an automatic cut", () => {
    const screens = start()
    screens.releaseHold()
    screens.show(slide({ kind: 'fade', duration: 220 }), { rank: 'slide' })
    expect(screens.state().transition).toEqual(CUT)
    screens.show(verse)
    expect(screens.state().transition).toEqual({ kind: 'fade', duration: 220 })
  })
})
