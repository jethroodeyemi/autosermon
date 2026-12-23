/**
 * The Go to next timer, 21 Dec: a presentation whose slides go on by
 * themselves once one is clicked, as ProPresenter's do ("Cant we have a
 * slideshow that can go itself once i click on the first").
 *
 * One time for the whole presentation, or a slide's own; the last goes on to
 * the first or stays; disabled slides are passed over; a video that plays
 * once finishes first; and anything else going up ends it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { textSlide } from '../../src/shared/defaults'
import {
  coerceGoToNext,
  goToNextAt,
  goToNextLabel,
  goToNextMarks,
  goToNextOf,
  goToNextSeconds,
  goToNextSlide,
  goesOn,
  videoSeconds,
  withGoToNext,
  withGoToNextLoop,
  withSlideGoToNext
} from '../../src/shared/go-to-next'
import type { MediaLayer, ProgramContent, ProgramState, ServiceItem, Slide } from '../../src/shared/types'
import { goToNextClock, type GoToNextClock } from '../../src/main/services/go-to-next'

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
  class BrowserWindow {
    static getAllWindows(): unknown[] {
      return []
    }
    constructor() {
      throw new Error('no windows in a unit test')
    }
  }
  return {
    app: { getPath: () => tmpdir(), getVersion: () => '0.0.0', isPackaged: false, getName: () => 'AutoSermon' },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { showItemInFolder: () => undefined },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
    protocol: { registerSchemesAsPrivileged: () => undefined },
    BrowserWindow,
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      getDisplayNearestPoint: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { startApp } = await import('./assistant-harness')

/** A deck of slides named by letters; a lower-case one is disabled. */
const deck = (letters: string, extra: Partial<ServiceItem> = {}): ServiceItem => ({
  id: 'deck',
  kind: 'presentation',
  name: 'Welcome',
  color: '#fff',
  slides: [...letters].map((c) => ({ ...textSlide(`${c} words`, { id: c }), ...(c === c.toLowerCase() ? { disabled: true } : {}) })),
  arrangement: null,
  tags: [],
  createdAt: 0,
  updatedAt: 0,
  ...extra
})
type Up = Extract<ProgramContent, { type: 'slide' }>
const up = (item: ServiceItem, index: number): Up => ({ type: 'slide', itemId: item.id, slideIndex: index, slide: item.slides[index]! })
const video = (over: Partial<MediaLayer> = {}): MediaLayer => ({
  id: 'v',
  kind: 'video',
  name: 'Video',
  rect: { x: 0, y: 0, w: 1920, h: 1080 },
  rotation: 0,
  opacity: 1,
  visible: true,
  locked: false,
  assetId: 'clip',
  url: null,
  fit: 'cover',
  loop: false,
  autoplay: true,
  muted: true,
  radius: 0,
  ...over
})
const withVideo = (slide: Slide, over?: Partial<MediaLayer>): Slide => ({ ...slide, layers: [video(over), ...slide.layers] })

describe('the time', () => {
  it('is one for the whole presentation, which the last slide then goes round from', () => {
    const timed = withGoToNext(deck('ABC'), 10)
    expect(timed.goToNext).toEqual({ seconds: 10, loop: true })
    expect(timed.slides.map((s) => goToNextOf(timed, s))).toEqual([10, 10, 10])
    expect(goesOn(deck('ABC'))).toBe(false)
    expect(goesOn(timed)).toBe(true)
    // Told once to stop at the last, it goes on doing so at another time.
    expect(withGoToNext(withGoToNextLoop(timed, false), 5).goToNext).toEqual({ seconds: 5, loop: false })
    expect(goesOn(withGoToNext(timed, null))).toBe(false)
  })

  it('is a slide’s own when it has one, None among them, until the presentation is set again', () => {
    const mixed = withSlideGoToNext(withSlideGoToNext(withGoToNext(deck('ABC'), 10), [1], 30), [2], null)
    expect(mixed.slides.map((s) => goToNextOf(mixed, s))).toEqual([10, 30, null])
    // The presentation's own time on a slide is no time of its own.
    expect(withSlideGoToNext(mixed, [1], 10).slides[1]).not.toHaveProperty('goToNext')
    expect(withGoToNext(mixed, 5).slides.some((s) => 'goToNext' in s)).toBe(false)
    // One slide of a presentation that had none.
    const one = withSlideGoToNext(deck('ABC'), [0], 8)
    expect(one.slides.map((s) => goToNextOf(one, s))).toEqual([8, null, null])
    expect(one.goToNext).toEqual({ seconds: null, loop: true })
    expect(goesOn(one)).toBe(true)
  })

  it('is read from what is typed and from a file, to a tenth and an hour at most', () => {
    expect(['5', ' 2,5 ', '0', '0.04', '99999'].map(goToNextSeconds)).toEqual([5, 2.5, 0, 0, 3600])
    expect(['', 'soon', '-1', null, undefined, NaN, {}].map(goToNextSeconds)).toEqual([null, null, null, null, null, null, null])
    expect(coerceGoToNext({ seconds: 5, loop: true, more: 1 })).toEqual({ seconds: 5, loop: true })
    expect(coerceGoToNext({ seconds: 'x', loop: 'yes' })).toBeUndefined()
    expect(coerceGoToNext({ loop: true })).toEqual({ seconds: null, loop: true })
    expect(coerceGoToNext(10)).toBeUndefined()
  })

  it('is written in seconds, and in minutes from 100 of them', () => {
    expect([0, 5, 2.5, 99, 100, 150, 3600].map(goToNextLabel)).toEqual(['0 s', '5 s', '2.5 s', '99 s', '1:40', '2:30', '60:00'])
  })
})

describe('what comes next', () => {
  const nextOf = (item: ServiceItem, index: number): string | null => goToNextSlide(item, up(item, index))?.slide.id ?? null

  it('is the slide after it, past the disabled ones, and after the last the first of those that are not', () => {
    const loops = withGoToNext(deck('aBcDe'), 5)
    expect([0, 1, 2, 3, 4].map((i) => nextOf(loops, i))).toEqual(['B', 'D', 'D', 'B', 'B'])
    const stays = withGoToNextLoop(loops, false)
    expect([1, 3, 4].map((i) => nextOf(stays, i))).toEqual(['D', null, null])
  })

  it('is nothing in a presentation of one slide, or for a slide of another', () => {
    expect(nextOf(withGoToNext(deck('A'), 5), 0)).toBeNull()
    expect(nextOf(withGoToNext(deck('Ab'), 5), 0)).toBeNull()
    expect(goToNextSlide(deck('AB'), { ...up(deck('AB'), 0), itemId: 'other' })).toBeNull()
    expect(goToNextSlide(deck('AB'), { type: 'message', text: 'Hello' })).toBeNull()
  })

  it('follows a song’s own order, a slide it repeats included', () => {
    const song = withGoToNext(deck('ABC', { arrangement: ['A', 'B', 'A', 'C'] }), 5)
    expect(goToNextSlide(song, { type: 'slide', itemId: 'deck', slideIndex: 2, slide: song.slides[0] })?.slide.id).toBe('C')
    expect(goToNextSlide(song, { type: 'slide', itemId: 'deck', slideIndex: 3, slide: song.slides[2] })).toMatchObject({ slideIndex: 0, slide: { id: 'A' } })
  })

  it('goes on from where a slide was once that is deleted', () => {
    const was = deck('ABC')
    const now = { ...was, slides: was.slides.filter((s) => s.id !== 'B') }
    expect(goToNextSlide(now, up(was, 1))?.slide.id).toBe('C')
  })

  it('is marked on the cards: after how long, and where it goes back to the first', () => {
    const item = withSlideGoToNext(withGoToNext(deck('ABcD'), 5), [1], null)
    expect([...goToNextMarks(item)]).toEqual([
      ['A', { seconds: 5, loops: false }],
      ['c', { seconds: 5, loops: false }],
      ['D', { seconds: 5, loops: true }]
    ])
    expect(goToNextMarks(withGoToNextLoop(item, false)).has('D')).toBe(false)
    expect(goToNextMarks(deck('AB')).size).toBe(0)
  })
})

describe('a video on the slide', () => {
  it('that plays once is let finish; one that loops, is hidden or waits for a click is not waited for', () => {
    const lengthOf = (id: string): number | undefined => (id === 'clip' ? 12 : id === 'long' ? 40 : undefined)
    const slide = textSlide('Words', { id: 'x' })
    expect(videoSeconds(withVideo(slide), lengthOf)).toBe(12)
    expect(videoSeconds(withVideo(withVideo(slide), { id: 'v2', assetId: 'long' }), lengthOf)).toBe(40)
    for (const over of [{ loop: true }, { visible: false }, { autoplay: false }, { assetId: 'unread' }, { assetId: null }] as Partial<MediaLayer>[]) {
      expect(videoSeconds(withVideo(slide, over), lengthOf), JSON.stringify(over)).toBe(0)
    }
    expect(videoSeconds({ ...slide, background: { type: 'video', value: '', assetId: 'clip', loop: false } }, lengthOf)).toBe(12)
    expect(videoSeconds({ ...slide, background: { type: 'video', value: '', assetId: 'clip' } }, lengthOf)).toBe(0)
  })

  it('ends before the wait begins, and with no video a slide is up a second at least', () => {
    expect(goToNextAt(1000, 1000, 0, 5)).toBe(6000)
    expect(goToNextAt(1000, 1000, 0, 0)).toBe(2000)
    // Half a second over its length, for its start on the screens.
    expect(goToNextAt(1000, 1000, 12, 0)).toBe(13_500)
    expect(goToNextAt(1000, 1000, 12, 5)).toBe(18_500)
    // Over by the time one was set: from then.
    expect(goToNextAt(1000, 60_000, 12, 5)).toBe(65_000)
  })
})

describe('the clock', () => {
  let item: ServiceItem
  let content: ProgramContent | null = null
  let shown: string[] = []
  let told = 0
  let clock: GoToNextClock
  let lengths: Record<string, number> = {}
  const send = (next: ProgramContent | null): void => {
    content = next
    if (next) clock.sent(next)
    clock.seen(content)
  }
  const pass = (seconds: number): void => void vi.advanceTimersByTime(Math.round(seconds * 1000))

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(1_000_000)
    item = withGoToNext(deck('ABC'), 5)
    content = null
    shown = []
    told = 0
    lengths = {}
    clock = goToNextClock({
      content: () => content,
      item: (id) => (id === item.id ? item : undefined),
      length: (id) => lengths[id],
      show: (next) => {
        shown.push(next.slide.id)
        send(next)
      },
      changed: () => void told++
    })
  })
  afterEach(() => {
    clock.stop()
    vi.useRealTimers()
  })

  it('goes on from the slide that was clicked, one after another, and round again', () => {
    send(up(item, 0))
    expect(clock.nextAt()).toBe(1_005_000)
    pass(4.9)
    expect(shown).toEqual([])
    pass(0.1)
    expect(shown).toEqual(['B'])
    pass(15)
    expect(shown).toEqual(['B', 'C', 'A', 'B'])
  })

  it('stops at the last when it does not loop', () => {
    item = withGoToNextLoop(item, false)
    send(up(item, 1))
    pass(5)
    expect(shown).toEqual(['C'])
    expect(clock.nextAt()).toBeUndefined()
    pass(60)
    expect(shown).toEqual(['C'])
  })

  it('starts the wait again on another click, and ends with the slide', () => {
    send(up(item, 0))
    pass(4)
    send(up(item, 0))
    pass(4)
    expect(shown).toEqual([])
    // A verse, say, and then nothing.
    send({ type: 'message', text: 'Welcome' })
    expect(clock.nextAt()).toBeUndefined()
    pass(60)
    send(up(item, 1))
    send(null)
    pass(60)
    expect(shown).toEqual([])
  })

  it('counts a time set while the slide is up from when it was set', () => {
    item = withGoToNext(item, null)
    send(up(item, 0))
    pass(60)
    expect(shown).toEqual([])
    item = withGoToNext(item, 10)
    clock.refresh()
    expect(told).toBe(1)
    pass(9)
    // Something else in the library: the wait is what it was.
    clock.refresh()
    expect([shown, told]).toEqual([[], 1])
    pass(1)
    expect(shown).toEqual(['B'])
    item = withSlideGoToNext(item, [1], null)
    clock.refresh()
    expect(clock.nextAt()).toBeUndefined()
    pass(60)
    expect(shown).toEqual(['B'])
  })

  it('goes on to what is next when the time comes, not to what was next when the slide went up', () => {
    send(up(item, 0))
    pass(2)
    item = { ...item, slides: item.slides.map((s) => (s.id === 'B' ? { ...s, disabled: true } : s)) }
    clock.refresh()
    pass(3)
    expect(shown).toEqual(['C'])
  })

  it('waits for a video whose length is read in after it went up', () => {
    item = { ...item, slides: item.slides.map((s) => (s.id === 'A' ? withVideo(s) : s)) }
    send(up(item, 0))
    expect(clock.nextAt()).toBe(1_005_000)
    pass(1)
    lengths = { clip: 12 }
    clock.lengthRead()
    // Its end is counted from when it went up.
    expect(clock.nextAt()).toBe(1_017_500)
    pass(16.4)
    expect(shown).toEqual([])
    pass(0.1)
    expect(shown).toEqual(['B'])
  })
})

describe('the desk', () => {
  let root = ''
  let app: Awaited<ReturnType<typeof startApp>>
  let saved: ServiceItem
  const program = (): Promise<ProgramState> => app.call<ProgramState>('program:state')
  const shownSlide = async (): Promise<string | null> => {
    const { content } = await program()
    return content?.type === 'slide' ? content.slide.id : null
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'autosermon-go-to-next-'))
    app = await startApp(root)
    saved = await app.call<ServiceItem>('library:saveItem', withGoToNext(deck('ABC'), 5))
  })
  afterAll(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  })
  afterEach(async () => {
    await app.call('program:clear')
    vi.useRealTimers()
  })

  it('goes on after a click with the screens off, says when, and stops at a Clear', async () => {
    expect(saved.goToNext).toEqual({ seconds: 5, loop: true })
    await app.call('program:show', up(saved, 1))
    expect((await program()).nextAt).toBe(Date.now() + 5000)
    vi.advanceTimersByTime(5000)
    expect(await shownSlide()).toBe('C')
    vi.advanceTimersByTime(5000)
    expect(await shownSlide()).toBe('A')
    await app.call('program:clear')
    expect((await program()).nextAt).toBeUndefined()
    vi.advanceTimersByTime(60_000)
    expect(await shownSlide()).toBeNull()
  })

  it('leaves a slide another desk sent to that desk', async () => {
    await app.call('program:show', up(saved, 0), { actions: false })
    expect((await program()).nextAt).toBeUndefined()
    vi.advanceTimersByTime(60_000)
    expect(await shownSlide()).toBe('A')
  })

  it('runs the actions of the slide it goes on to, as a click on it does', async () => {
    const acting = { ...saved, slides: saved.slides.map((s) => (s.id === 'B' ? { ...s, actions: [{ id: 'x', kind: 'stage-message' as const, text: 'Doors' }] } : s)) }
    await app.call('library:saveItem', acting)
    await app.call('program:show', up(acting, 0))
    vi.advanceTimersByTime(5000)
    expect((await program()).stageMessage?.text).toBe('Doors')
    await app.call('program:stageMessage', null)
  })
})
