/**
 * A verse the app put up over the sermon's slides, and the deck taking the
 * screens back.
 *
 * Auto live puts up a verse the preacher reads, ranked above a slide so that
 * nothing automatic covers a congregation's reading, and held for "Clear
 * after", two minutes. Over a sermon followed from its deck that rank refused
 * every move of the deck for the whole two minutes. Now the deck takes the
 * screens back once the verse has been up long enough to read and the
 * preacher has gone back to the slide, or on to the next one.
 *
 * Driven through the director module itself, as director-session-context
 * does, with a program that keeps the order of precedence as program.ts
 * keeps it. The deck and the words are the 19 Jul service's: its fourth and
 * fifth slides, and what the recogniser heard at 50:59-51:11 and 54:10-54:16.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext, ServiceModule } from '../../src/main/context'
import type { MainEvent, ProgramContent, Schedule, ServiceItem, Session, TranscriptLine } from '../../src/shared/types'
import { defaultSettings, textSlide } from '../../src/shared/defaults'
import { claimOf, outranked, type ShowRank } from '../../src/main/services/screen-rank'

const taps = vi.hoisted(() => new Set<(event: MainEvent) => void>())
vi.mock('../../src/main/ipc', () => ({
  onMainEvent: (listener: (event: MainEvent) => void) => {
    taps.add(listener)
    return () => void taps.delete(listener)
  }
}))

const JULY = [
  'Let’s Examine The Materials\n1. Wood, Hay & Stubble\n1 Corinthians 3:12-13\nCommon, cheap, and quick to gather – and they burn quickly.\nLiving for temporary gains – Philippians 3:19; 1 Timothy 6:5\nBuilding a reputation without building character – Matthew 23:27-28\nActivity without intimacy – Isaiah 29:13\nBuilding with hypocrisy and emotions',
  '2. Gold, Silver & Precious Stones\nText: 1 Corinthians 3:12-13\nRefined, costly, and able to pass through intense heat without being destroyed.\nSound doctrine and Spirit-produced character – Psalm 12:6; Galatians 5:22-23\nGod builds with precious stones – Isaiah 28:16; Revelation 21:19-21\nThese survive the fire - 1 Corinthians 3:14'
]
const DECK: ServiceItem = {
  id: 'deck',
  kind: 'presentation',
  name: 'Christ Our Solid Foundation',
  color: '#d97706',
  slides: JULY.map((notes) => textSlide(notes.split('\n')[0] ?? '', { notes })),
  tags: ['powerpoint'],
  createdAt: 0,
  updatedAt: 0
}

const VERSE: ProgramContent = {
  type: 'scripture',
  ref: '1 Timothy 6:5',
  translation: 'KJV',
  verses: [
    {
      book: '1 Timothy',
      chapter: 6,
      verse: 5,
      text: 'Perverse disputings of men of corrupt minds, and destitute of the truth, supposing that gain is godliness: from such withdraw thyself.'
    }
  ]
} as unknown as ProgramContent

const CHORUS: ServiceItem = {
  id: 'chorus',
  kind: 'song',
  name: 'A chorus',
  color: '#2563eb',
  slides: [textSlide('Hallelujah, hallelujah')],
  createdAt: 0,
  updatedAt: 0
}

const rig = () => {
  const settings = defaultSettings()
  const session = { id: 's-word', name: 'The Word', kind: 'word', duration: 3600, triggered: false, presentationId: 'deck' } as Session
  const library = {
    items: [DECK, CHORUS],
    playlists: [],
    schedules: [{ id: 'sched', name: 'Sunday', sessions: [session], createdAt: 0, updatedAt: 0 } as unknown as Schedule]
  }
  /*
   * The screens' order of precedence, as program.ts keeps it: what the app
   * puts up claims the screens at its rank until its time runs out or the
   * claim is let go, and a lower rank is refused meanwhile.
   */
  let content: ProgramContent | null = null
  let contentAt = 0
  let shownLagMs: number | null = null
  let holding: ShowRank | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const key = (c: ProgramContent): string =>
    c.type === 'slide' ? `slide:${c.itemId}:${c.slideIndex}` : c.type === 'scripture' ? `verse:${c.ref}` : c.type
  const program = {
    state: () => ({ content, contentAt, shownLagMs }),
    show: (next: ProgramContent, opts?: { holdMs?: number; rank?: ShowRank; heardAt?: number }) => {
      if (outranked(holding, opts?.rank)) return false
      if (!content || key(content) !== key(next)) contentAt = Date.now()
      content = next
      shownLagMs = typeof opts?.heardAt === 'number' ? Date.now() - opts.heardAt : null
      if (timer) clearTimeout(timer)
      timer = null
      holding = claimOf(opts?.rank)
      if (opts?.holdMs) {
        timer = setTimeout(() => {
          timer = null
          holding = null
          content = null
        }, opts.holdMs)
      }
      return true
    },
    releaseHold: () => {
      if (timer) clearTimeout(timer)
      timer = null
      holding = null
    },
    clearSlide: () => {
      content = null
    }
  }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const ctx = {
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    emit: () => undefined,
    toast: () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => unknown) => void handlers.set(key, fn),
    services: {
      library: {
        snapshot: async () => ({ items: [...library.items], playlists: [], schedules: [...library.schedules] }),
        getItem: (id: string) => library.items.find((i) => i.id === id)
      },
      program,
      timer: { scheduleId: () => 'sched', startSession: () => undefined }
    }
  } as unknown as ServiceContext
  return { ctx, handlers, program }
}
type Rig = ReturnType<typeof rig>

let director: ServiceModule

/** The service started and moved into the sermon, which puts the deck's first slide up. */
const preaching = async (r: Rig): Promise<void> => {
  vi.resetModules()
  director = (await import('../../src/main/services/director')).default
  await director.register(r.ctx)
  await director.ready?.()
  await r.handlers.get('director:use')!('sched', null)
  await r.handlers.get('director:start')!()
  await r.handlers.get('director:goToSegment')!(0)
}

/** Auto live putting up the verse the preacher just read, as the renderer's store does. */
const verseUp = (r: Rig): void => {
  expect(r.program.show(VERSE, { holdMs: 120_000, rank: 'verse', heardAt: Date.now() - 900 })).toBe(true)
}

/** A paragraph as the recogniser hands it over: the whole of it so far, `seconds` from now. */
const heard = async (r: Rig, seconds: number, id: string, text: string, final = false): Promise<void> => {
  await vi.advanceTimersByTimeAsync(seconds * 1000)
  r.ctx.services.director!.onLine({ id, t: 0, text, final } as TranscriptLine)
}

const up = (r: Rig): string => {
  const c = r.program.state().content
  return c?.type === 'slide' ? `slide ${c.slideIndex + 1}` : c?.type === 'scripture' ? c.ref : 'nothing'
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 6, 19, 10, 0, 0))
})

// The first test loads the director, which takes a few seconds on its own.
vi.setConfig({ testTimeout: 30_000 })

afterEach(async () => {
  await director?.dispose?.()
  taps.clear()
  vi.useRealTimers()
})

describe('a verse the app put up over the sermon', () => {
  /*
   * 50:59, 1 Timothy 6:5 read and put up. 51:11, "…what does it also mean
   * to build wood and… reputation without character": the fourth slide's
   * words again, and the operator had it back at 51:10.
   */
  it('gives the screens back to the slide once the preacher is back on it', async () => {
    const r = rig()
    await preaching(r)
    expect(up(r)).toBe('slide 1')
    await vi.advanceTimersByTimeAsync(55_000)
    verseUp(r)
    const p24 = 'Answer to prayers, the goodness of God. They seek. They see gain as godliness, according to 1 Timothy 6, verse 5.'
    await heard(r, 3, 'p24', p24)
    await heard(r, 3, 'p24', `${p24} That's a weak foundation to build with.`)
    // Six seconds up: still being read.
    expect(up(r)).toBe('1 Timothy 6:5')
    await heard(r, 4, 'p24', `${p24} That's a weak foundation to build with. What does it also mean to build wood and stop.`)
    await heard(r, 2, 'p24', `${p24} That's a weak foundation to build with. What does it also mean to build wood and stop. Reputation without character`)
    expect(up(r)).toBe('slide 1')
  })

  /*
   * 54:12, "Very weak foundation. Now the second category. Gold, silver,
   * precious stones": the fifth slide, which the operator put up at 54:14.
   */
  it('gives the screens to the next slide preached once the verse has been up long enough to read', async () => {
    const r = rig()
    await preaching(r)
    await vi.advanceTimersByTimeAsync(40_000)
    verseUp(r)
    await vi.advanceTimersByTimeAsync(10_000)
    await heard(r, 2, 'p30', 'Whoever is building this way, in any of these ways of describes, is building on a very weak foundation.', true)
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Second category')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category.', true)
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold silver')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold silver precious stones')
    expect(up(r)).toBe('slide 2')
  })

  /*
   * 6 May: 1 John 1:2 came down after its two minutes and the screens were
   * empty for 101 s while the fifth slide was preached, until its own words
   * were said again. The livestream's screens are never empty in a sermon.
   */
  it('puts the slide back at once when the verse comes down at the end of its time', async () => {
    const r = rig()
    await preaching(r)
    await vi.advanceTimersByTimeAsync(30_000)
    verseUp(r)
    await heard(r, 3, 'p40', 'They see gain as godliness, according to 1 Timothy 6, verse 5.', true)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(up(r)).toBe('nothing')
    await heard(r, 1, 'p41', 'And so they went on their way, rejoicing.')
    expect(up(r)).toBe('slide 1')
  })

  // 8 Nov: a chorus the preacher led, cleared, and nothing up for 92 s after it.
  it('puts the slide back at once when a song put up over it is cleared', async () => {
    const r = rig()
    await preaching(r)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(r.program.show({ type: 'slide', itemId: 'chorus', slideIndex: 0, slide: CHORUS.slides[0] } as ProgramContent, { holdMs: 120_000, rank: 'slide' })).toBe(true)
    await heard(r, 3, 'p50', 'Hallelujah, hallelujah.', true)
    r.program.clearSlide()
    await heard(r, 2, 'p51', 'Amen. You may be seated.')
    expect(up(r)).toBe('slide 1')
  })

  it('leaves the screens to a verse the operator put up', async () => {
    const r = rig()
    await preaching(r)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(r.program.show(VERSE)).toBe(true)
    await heard(r, 12, 'p60', 'Reputation without character. What does it also mean to build wood and stubble.', true)
    expect(up(r)).toBe('1 Timothy 6:5')
  })

  it('keeps the screens while the verse is still being read', async () => {
    const r = rig()
    await preaching(r)
    await vi.advanceTimersByTimeAsync(50_000)
    await heard(r, 2, 'p30', 'Whoever is building this way, in any of these ways of describes, is building on a very weak foundation.', true)
    verseUp(r)
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Second category')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category.', true)
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold silver')
    await heard(r, 1, 'p31', 'Very weak foundation. Now the Now the second category. Gold silver precious stones')
    expect(up(r)).toBe('1 Timothy 6:5')
  })
})
