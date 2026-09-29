/**
 * "Show" on a song asked of the band.
 *
 * A song is only ever offered: it is the band's to start. Pressing Show on
 * one asked the request layer to carry it out, which offered it a second
 * time — a duplicate line on the rail — and answered false, so the operator
 * read "That could not be carried out now." The rail now opens the song from
 * the library instead, and accepting a song changes nothing and says nothing.
 */
import { describe, expect, it } from 'vitest'
import { createRequests } from '../../src/main/services/transcription/requests'
import { songForRequest, titleScore } from '../../src/renderer/src/lib/songRequest'
import { defaultSettings } from '../../src/shared/defaults'
import type { ServiceContext } from '../../src/main/context'
import type { HeardRequest, MainEvent, ServiceItem, Settings } from '../../src/shared/types'

const fakeContext = (): { ctx: ServiceContext; heard: HeardRequest[]; shown: unknown[] } => {
  const settings: Settings = defaultSettings()
  settings.voice.requests = { ...settings.voice.requests, mode: 'act', song: 'suggest' }
  const heard: HeardRequest[] = []
  const shown: unknown[] = []
  const ctx = {
    settings: () => settings,
    emit: (event: MainEvent) => {
      if (event.type === 'transcription:request') heard.push(event.request)
    },
    toast: () => undefined,
    patchSettings: async () => settings,
    services: {
      program: {
        state: () => ({ content: null, shownLagMs: null }),
        show: (content: unknown) => {
          shown.push(content)
          return true
        },
        clear: () => undefined,
        clearSlide: () => undefined
      },
      bible: { parse: () => [], verses: () => [], installed: () => [] },
      director: { state: () => ({ singingNow: false }) }
    }
  } as unknown as ServiceContext
  return { ctx, heard, shown }
}

describe('accepting a song that was offered', () => {
  it('is offered once, and accepting it neither repeats the offer nor touches the screens', () => {
    const { ctx, heard, shown } = fakeContext()
    const requests = createRequests(ctx)
    const line = 'Can the choir please give us Way Maker.'
    requests.observe('p1', line, line)

    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({ decision: 'offered', action: 'song', target: 'way maker' })

    expect(requests.accept(heard[0].id)).toBe(false)
    expect(heard, 'accepting a song offered it again').toHaveLength(1)
    expect(shown).toEqual([])
  })
})

const song = (id: string, name: string, kind: ServiceItem['kind'] = 'song'): ServiceItem =>
  ({ id, name, kind, slides: [], color: '#fff', tags: [], createdAt: 0, updatedAt: 0 }) as unknown as ServiceItem

describe('finding the song the room asked for', () => {
  const library = [
    song('a', 'Way Maker'),
    song('b', 'Way Maker (Live)'),
    song('c', 'Great Are You Lord'),
    song('d', 'Way Maker', 'presentation'),
    song('e', 'Goodness of God')
  ]

  it('prefers the exact title, then the shortest name that holds it', () => {
    expect(songForRequest('way maker', library)?.id).toBe('a')
    expect(songForRequest('way maker', library.filter((s) => s.id !== 'a'))?.id).toBe('b')
  })

  it('finds a title heard with a word or two either side', () => {
    expect(songForRequest('great are you lord again', library)?.id).toBe('c')
  })

  it('finds nothing rather than something loosely alike', () => {
    expect(songForRequest('amazing grace', library)).toBeNull()
    expect(titleScore('god', 'Goodness of God')).toBe(0)
    expect(songForRequest('mercy', library)).toBeNull()
  })

  it('only offers songs', () => {
    expect(songForRequest('way maker', [song('d', 'Way Maker', 'presentation')])).toBeNull()
  })
})
