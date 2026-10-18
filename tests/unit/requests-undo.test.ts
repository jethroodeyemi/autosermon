/**
 * Undo on a request from the room.
 *
 * The rail's Undo sends the id of the line it shows. The act was filed for
 * undo under an id of its own, made separately, so Undo never found it and
 * always answered that it was too late — found by the assistant's exercise
 * of undo_request. One id now serves both; and an offer the operator
 * accepted can be undone by the id it was offered under, which is the one
 * the operator (or the assistant) pressed.
 */
import { describe, expect, it } from 'vitest'
import { createRequests } from '../../src/main/services/transcription/requests'
import { defaultSettings } from '../../src/shared/defaults'
import type { ServiceContext } from '../../src/main/context'
import type { HeardRequest, MainEvent, ProgramContent, RequestMode, Settings, VerseRef } from '../../src/shared/types'

const ASK = 'Media, can you please give us John chapter 3 verse 16.'

const app = (mode: RequestMode): { ctx: ServiceContext; heard: HeardRequest[]; screen: () => ProgramContent | null } => {
  const settings: Settings = defaultSettings()
  settings.voice.requests = { ...settings.voice.requests, mode }
  const heard: HeardRequest[] = []
  let content: ProgramContent | null = null
  const ctx = {
    settings: () => settings,
    emit: (event: MainEvent) => {
      if (event.type === 'transcription:request') heard.push(event.request)
    },
    toast: () => undefined,
    patchSettings: async () => settings,
    services: {
      program: {
        state: () => ({ content, shownLagMs: null }),
        show: (next: ProgramContent) => {
          content = next
          return true
        },
        clear: () => {
          content = null
        },
        clearSlide: () => {
          content = null
        }
      },
      bible: {
        parse: () => [],
        verses: (translation: string, ref: VerseRef) => [{ ref: 'John 3:16', bookIndex: ref.bookIndex, book: ref.book, chapter: ref.chapter, verse: ref.verse, text: 'For God so loved the world', translation }],
        installed: () => []
      },
      director: { state: () => ({ singingNow: false }) }
    }
  } as unknown as ServiceContext
  return { ctx, heard, screen: () => content }
}

describe('undoing a request from the room', () => {
  it('finds an act by the id the rail shows it under', () => {
    const { ctx, heard, screen } = app('act')
    const requests = createRequests(ctx)
    requests.observe('p1', ASK, ASK)
    const acted = heard.find((r) => r.decision === 'acted')
    expect(acted, 'the request was not carried out').toBeTruthy()
    expect(screen()).toMatchObject({ type: 'scripture', ref: 'John 3:16' })

    expect(requests.undo(acted!.id)).toBe(true)
    expect(screen()).toBeNull()
    expect(requests.undo(acted!.id), 'an act is undone once').toBe(false)
  })

  it('undoes an accepted offer by the id it was offered under, or by its act’s', () => {
    const { ctx, heard, screen } = app('suggest')
    const requests = createRequests(ctx)
    requests.observe('p1', ASK, ASK)
    const offered = heard.find((r) => r.decision === 'offered') as HeardRequest
    expect(screen()).toBeNull()

    expect(requests.accept(offered.id)).toBe(true)
    expect(screen()).toMatchObject({ type: 'scripture', ref: 'John 3:16' })
    expect(requests.undo(offered.id)).toBe(true)
    expect(screen()).toBeNull()

    // Offered again in a new paragraph, accepted, and undone from the rail's new line.
    requests.observe('p2', `${ASK} Again`, `${ASK} Again`)
    const again = heard.filter((r) => r.decision === 'offered').at(-1) as HeardRequest
    expect(again.id).not.toBe(offered.id)
    requests.accept(again.id)
    const acted = heard.filter((r) => r.decision === 'acted').at(-1) as HeardRequest
    expect(requests.undo(acted.id)).toBe(true)
    expect(screen()).toBeNull()
  })
})

describe('the requests a window loaded again gets back', () => {
  it('keeps every line told to the windows, newest first, until the next service', () => {
    const { ctx, heard } = app('suggest')
    const requests = createRequests(ctx)
    requests.observe('p1', ASK, ASK)
    requests.observe('p2', `${ASK} Again`, `${ASK} Again`)
    expect(heard.length, 'each paragraph wrote a line').toBe(2)
    expect(requests.heard()).toEqual([...heard].reverse())

    requests.reset()
    expect(requests.heard()).toEqual([])
  })

  it('keeps as many as the rail does', () => {
    const { ctx, heard } = app('suggest')
    const requests = createRequests(ctx)
    for (let i = 0; i < 70; i++) requests.observe(`p${i}`, `${ASK} ${i}`, `${ASK} ${i}`)
    expect(heard.length).toBe(70)
    expect(requests.heard()).toHaveLength(60)
    expect(requests.heard()[0]).toBe(heard.at(-1))
  })
})
