/**
 * "Next slide" by voice, and asked of the desk, in a song with an arrangement.
 *
 * The desk numbers a slide by the item's own list and the remote by the
 * arrangement, and both stepped by adding one to whatever index was up: the
 * Bridge put up from the desk (its own index 3) read as the arrangement's
 * fourth place, so "next slide" showed the Bridge again. The slide is now
 * found by its id, as the remote's arrows already find it (shared/stage.ts).
 */
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { MainEvent, ProgramContent, ServiceItem, Slide } from '../../src/shared/types'
import { defaultSettings } from '../../src/shared/defaults'
import { createVoiceCommands } from '../../src/main/services/transcription/voice'
import { createRequests } from '../../src/main/services/transcription/requests'

const slide = (id: string): Slide => ({ id, layers: [] }) as unknown as Slide

/** V1 C V2 B, sung V1 C V2 C B C. */
const song = (arranged = true): ServiceItem =>
  ({
    id: 'song',
    kind: 'song',
    name: 'Song',
    slides: [slide('v1'), slide('c'), slide('v2'), slide('b')],
    arrangement: arranged ? ['v1', 'c', 'v2', 'c', 'b', 'c'] : null
  }) as unknown as ServiceItem

const up = (item: ServiceItem, slideIndex: number, id: string): ProgramContent => ({
  type: 'slide',
  itemId: item.id,
  slideIndex,
  slide: item.slides.find((s) => s.id === id)!
})

const rig = (item: ServiceItem, first: ProgramContent) => {
  const settings = defaultSettings()
  settings.hotkeys.voiceSlideControl = { key: '', enabled: true }
  settings.voice.requests = { mode: 'act' }
  let content: ProgramContent | null = first
  const shown: ProgramContent[] = []
  const toasts: string[] = []
  const ctx = {
    settings: () => settings,
    toast: (_kind: string, text: string) => void toasts.push(text),
    emit: (_event: MainEvent) => undefined,
    patchSettings: async () => settings,
    services: {
      library: { getItem: (id: string) => (id === item.id ? item : undefined) },
      program: {
        state: () => ({ content, shownLagMs: null }),
        show: (next: ProgramContent) => {
          content = next
          shown.push(next)
          return true
        }
      },
      bible: { parse: () => [], verses: () => [], installed: () => [] },
      director: { state: () => ({ singingNow: false }) }
    }
  } as unknown as ServiceContext
  return { ctx, shown, toasts }
}

const placeOf = (c: ProgramContent | undefined): string =>
  c?.type === 'slide' ? `${c.slideIndex}:${c.slide.id}` : 'none'

describe('voice: next and previous slide in an arrangement', () => {
  it('goes on from the Bridge put up from the desk, not back to it', () => {
    const item = song()
    const r = rig(item, up(item, 3, 'b'))
    const voice = createVoiceCommands(r.ctx)
    expect(voice.handle('next slide')).toBe(true)
    // The last chorus, at its place in the arrangement.
    expect(placeOf(r.shown[0])).toBe('5:c')
  })

  it('tells the second chorus from the first when the remote put it up', () => {
    const item = song()
    const r = rig(item, up(item, 3, 'c'))
    const voice = createVoiceCommands(r.ctx)
    voice.handle('next slide')
    expect(placeOf(r.shown[0])).toBe('4:b')
    voice.handle('previous slide')
    expect(placeOf(r.shown[1])).toBe('3:c')
  })

  it('says so at the end of the arrangement', () => {
    const item = song()
    const r = rig(item, up(item, 5, 'c'))
    const voice = createVoiceCommands(r.ctx)
    expect(voice.handle('next slide')).toBe(true)
    expect(r.shown).toEqual([])
    expect(r.toasts).toContain('Last slide.')
  })

  it('steps through the item’s own slides when it has no arrangement', () => {
    const item = song(false)
    const r = rig(item, up(item, 1, 'c'))
    const voice = createVoiceCommands(r.ctx)
    voice.handle('next slide')
    expect(placeOf(r.shown[0])).toBe('2:v2')
    voice.handle('next slide')
    voice.handle('next slide')
    expect(r.shown).toHaveLength(2)
    expect(r.toasts).toContain('Last slide.')
  })
})

describe('a request from the room: the next slide in an arrangement', () => {
  it('goes on from the slide that is up, found by its id', () => {
    const item = song()
    const r = rig(item, up(item, 3, 'b'))
    createRequests(r.ctx).observe('p1', 'Next slide please.', 'Next slide please.')
    expect(placeOf(r.shown[0])).toBe('5:c')
  })

  it('goes back from the second chorus to the second verse', () => {
    const item = song()
    const r = rig(item, up(item, 3, 'c'))
    createRequests(r.ctx).observe('p1', 'Previous slide please.', 'Previous slide please.')
    expect(placeOf(r.shown[0])).toBe('2:v2')
  })
})

describe('past a disabled slide', () => {
  const item = song(false)
  item.slides[1]!.disabled = true
  item.slides[3]!.disabled = true

  it('by voice', () => {
    const r = rig(item, up(item, 0, 'v1'))
    const voice = createVoiceCommands(r.ctx)
    voice.handle('next slide')
    expect(placeOf(r.shown[0])).toBe('2:v2')
    voice.handle('next slide')
    expect(r.toasts).toContain('Last slide.')
    voice.handle('previous slide')
    expect(placeOf(r.shown[1])).toBe('0:v1')
  })

  it('by a request from the room', () => {
    const r = rig(item, up(item, 0, 'v1'))
    createRequests(r.ctx).observe('p1', 'Next slide please.', 'Next slide please.')
    expect(placeOf(r.shown[0])).toBe('2:v2')
  })
})
