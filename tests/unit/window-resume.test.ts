/**
 * The operator window started again part-way through a service, and the
 * settings writes a window makes on its own.
 *
 * A window brought back after a crash started as a fresh one: Auto live off
 * (pushed to the director, which went on following the sermon with nothing
 * reaching the screens), the transcript, the cards, the notes and the requests
 * empty. What is pinned here:
 *
 *  - a fresh start keeps Auto live off and tells the director so;
 *  - a start again takes the switch from the director, else from this window's
 *    own copy, else off; and the service so far from main;
 *  - what reached the window while it waited is laid over what main sent;
 *  - the chapter browser writes where it got to once it settles, not for every
 *    chapter passed, and lets go of a position written from elsewhere;
 *  - an answer to a settings write already heard is not adopted twice;
 *  - a shortcut hint names the key bound, and nothing when it is off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WindowResume } from '../../src/shared/ipc'
import type { AiNote, Detection, DirectorState, HeardRequest, Settings, TranscriptLine, TranscriptSession } from '../../src/shared/types'
import { resumedAutoLive, resumedService, useStore } from '../../src/renderer/src/store'
import { hotkeyLabel } from '../../src/renderer/src/hooks/useHotkeyLabel'
import { keyLabel } from '../../src/renderer/src/lib/chord'

const line = (id: string, text: string, final = true): TranscriptLine => ({ id, t: 0, text, final }) as TranscriptLine

const detection = (id: string, ref: string, at: number, confidence = 90): Detection =>
  ({ id, kind: 'direct', ref, verses: [], confidence, sourceText: ref, at, starred: false, read: false, wentLive: false }) as Detection

const note = (id: string): AiNote => ({ id, text: id, type: 'point', at: 0, starred: false, shared: false }) as AiNote

const request = (id: string): HeardRequest =>
  ({ id, at: 0, heard: id, rule: 'test', decision: 'acted', action: 'next slide', target: '' }) as HeardRequest

const session = (over: Partial<TranscriptSession> = {}): TranscriptSession => ({
  id: 's1',
  startedAt: 0,
  endedAt: null,
  lines: [],
  detections: [],
  notes: [],
  title: 'Sunday',
  ...over
})

const director = (over: Partial<DirectorState> = {}): DirectorState => ({ enabled: false, ...over }) as DirectorState

const settings = (over: Partial<Settings['bible']> = {}): Settings =>
  ({
    ui: { thumbWidth: 200, view: 'grid', theme: 'dark' },
    bible: { defaultTranslation: 'KJV', searchMode: 'offline', updateHistory: true, lastChapter: 'John 3', ...over },
    transcription: { mode: 'local' },
    hotkeys: {}
  }) as unknown as Settings

describe('the service so far, for a window started again', () => {
  it('changes nothing on a fresh start', () => {
    const st = useStore.getState()
    expect(resumedService({ again: false, session: null, requests: [] }, st)).toEqual({})
    expect(resumedService(null, st)).toEqual({})
  })

  it('takes main’s transcript, with the lines heard meanwhile laid over it', () => {
    const st = { ...useStore.getState(), transcript: [line('b', 'two, refined'), line('c', 'three', false)] }
    const got = resumedService({ again: true, session: session({ lines: [line('a', 'one'), line('b', 'two')] }), requests: [] }, st)
    expect(got.transcript?.map((l) => [l.id, l.text])).toEqual([
      ['a', 'one'],
      ['b', 'two, refined'],
      ['c', 'three']
    ])
  })

  it('makes the cards it made live, a repeat folded into the card it repeats, newest first', () => {
    const st = { ...useStore.getState(), detections: [detection('d4', 'Romans 8:28', 4_000)] }
    const got = resumedService(
      {
        again: true,
        session: session({
          detections: [detection('d1', 'John 3:16', 1_000, 80), detection('d2', 'Psalms 23:1', 2_000), detection('d3', 'John 3:16', 3_000, 95)]
        }),
        requests: []
      },
      st
    )
    expect(got.detections?.map((d) => [d.id, d.ref, d.confidence])).toEqual([
      ['d4', 'Romans 8:28', 90],
      ['d1', 'John 3:16', 95],
      ['d2', 'Psalms 23:1', 90]
    ])
  })

  it('keeps the notes and requests newest first, each once', () => {
    const st = { ...useStore.getState(), aiNotes: [note('n3'), note('n2')], requests: [request('r2')] }
    const got = resumedService(
      { again: true, session: session({ notes: [note('n1'), note('n2')] }), requests: [request('r2'), request('r1')] },
      st
    )
    expect(got.aiNotes?.map((n) => n.id)).toEqual(['n3', 'n2', 'n1'])
    expect(got.requests?.map((r) => r.id)).toEqual(['r2', 'r1'])
  })
})

describe('Auto live for a window started again', () => {
  it('is the director’s where it says', () => {
    expect(resumedAutoLive(director({ enabled: true, autoLive: false }), true)).toBe(false)
    expect(resumedAutoLive(director({ enabled: false, autoLive: true }), false)).toBe(true)
  })

  it('is this window’s own from before where the director does not say', () => {
    expect(resumedAutoLive(director({ enabled: true }), false)).toBe(false)
    expect(resumedAutoLive(director({ enabled: false }), true)).toBe(true)
  })

  it('is off where nothing says, a service running or not', () => {
    expect(resumedAutoLive(director({ enabled: true }), null)).toBe(false)
    expect(resumedAutoLive(director({ enabled: false }), null)).toBe(false)
    expect(resumedAutoLive(null, null)).toBe(false)
  })
})

/* ------------------------------------------------------------- boot */

let calls: Array<[string, unknown[]]> = []
let replies: Record<string, unknown> = {}

const api = (): unknown =>
  new Proxy(
    {},
    {
      get: (_target, key: string) => async (...args: unknown[]) => {
        calls.push([key, args])
        const reply = replies[key]
        return typeof reply === 'function' ? (reply as (...a: unknown[]) => unknown)(...args) : reply ?? null
      }
    }
  )

/** An empty library, as main sends its parts: the boot reads it in two steps. */
const parts = (collections: string[]): unknown => ({
  ...(collections.includes('items') ? { itemOrder: [], changedItems: [] } : {}),
  ...(collections.includes('playlists')
    ? { playlists: [], folders: [], themes: [], templates: [], schedules: [], layouts: [], deleted: [] }
    : {}),
  ...(collections.includes('media') ? { media: [], mediaFolders: [] } : {})
})

const pushed = (): unknown[] => calls.filter(([key]) => key === 'director:autoLive').map(([, args]) => args[0])

describe('boot', () => {
  beforeEach(() => {
    calls = []
    replies = {
      'settings:get': settings(),
      'library:parts': parts,
      'program:displays': [],
      'program:state': useStore.getState().program,
      'timer:state': useStore.getState().timer,
      'server:status': useStore.getState().server,
      'account:state': useStore.getState().account,
      'bible:parseRef': [],
      'ai:providers': [],
      'ai:reach': { ok: null, message: null, at: 0 }
    }
    ;(globalThis as unknown as { window: unknown }).window = { autosermon: api() }
    // Each test is a window of its own: no Auto live kept from the one before.
    try {
      sessionStorage.removeItem('autosermon.autoLive')
    } catch {
      /* no storage in this runtime */
    }
    useStore.setState({
      ready: false,
      autoLive: false,
      director: null,
      transcript: [],
      detections: [],
      aiNotes: [],
      requests: [],
      transcription: { state: 'idle', mode: 'local', elapsed: 0, level: 0 }
    })
  })

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('starts fresh with Auto live off, and says so to the director, though the director keeps its own on', async () => {
    replies['director:state'] = director({ enabled: false, autoLive: true })
    replies['app:resume'] = { again: false, session: null, requests: [] } satisfies WindowResume
    await useStore.getState().boot()
    expect(useStore.getState().autoLive).toBe(false)
    expect(pushed()).toEqual([false])
    expect(useStore.getState().director?.enabled).toBe(false)
  })

  it('started again mid-service takes up the switch, the transcript and the status main has', async () => {
    replies['director:state'] = director({ enabled: true, autoLive: true })
    replies['transcribe:status'] = { state: 'listening', mode: 'cloud', elapsed: 600, level: 0.2 }
    replies['app:resume'] = {
      again: true,
      session: session({ lines: [line('a', 'In the beginning')], detections: [detection('d1', 'Genesis 1:1', 1_000)], notes: [note('n1')] }),
      requests: [request('r1')]
    } satisfies WindowResume
    await useStore.getState().boot()
    const st = useStore.getState()
    expect(st.autoLive).toBe(true)
    expect(pushed()).toEqual([true])
    expect(st.director?.enabled).toBe(true)
    expect(st.transcription.state).toBe('listening')
    expect(st.transcript.map((l) => l.id)).toEqual(['a'])
    expect(st.detections.map((d) => d.ref)).toEqual(['Genesis 1:1'])
    expect(st.aiNotes.map((n) => n.id)).toEqual(['n1'])
    expect(st.requests.map((r) => r.id)).toEqual(['r1'])
  })

  it('started again with no switch from the director and none of its own (a Mac window opened from the Dock) starts with Auto live off', async () => {
    replies['director:state'] = director({ enabled: true })
    replies['app:resume'] = { again: true, session: null, requests: [] } satisfies WindowResume
    await useStore.getState().boot()
    expect(useStore.getState().autoLive).toBe(false)
    expect(pushed()).toEqual([false])
  })

  it('boots once for two calls at once, as React’s strict mode makes them', async () => {
    replies['app:resume'] = { again: false, session: null, requests: [] } satisfies WindowResume
    await Promise.all([useStore.getState().boot(), useStore.getState().boot()])
    expect(calls.filter(([key]) => key === 'app:resume')).toHaveLength(1)
    expect(calls.filter(([key]) => key === 'settings:get')).toHaveLength(1)
    // And again once that one is done.
    await useStore.getState().boot()
    expect(calls.filter(([key]) => key === 'settings:get')).toHaveLength(2)
  })

  it('still starts where the running service cannot be read', async () => {
    replies['director:state'] = () => Promise.reject(new Error('no director'))
    replies['transcribe:status'] = () => Promise.reject(new Error('no transcription'))
    replies['app:resume'] = () => Promise.reject(new Error('older main'))
    await useStore.getState().boot()
    const st = useStore.getState()
    expect(st.bootError).toBeNull()
    expect(st.ready).toBe(true)
    expect(st.autoLive).toBe(false)
    expect(st.transcription.state).toBe('idle')
  })
})

/* ---------------------------------------------- the browse position */

describe('the chapter browser’s position', () => {
  let patches: unknown[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    patches = []
    let saved = settings()
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: {
        'bible:parseRef': async (text: string) => {
          const m = /^(\w+) (\d+)(?::(\d+))?$/.exec(text)
          return m ? [{ book: m[1], bookIndex: 43, chapter: Number(m[2]), ...(m[3] ? { verse: Number(m[3]) } : {}) }] : []
        },
        'bible:chapter': async () => [],
        'settings:patch': async (patch: { bible?: Partial<Settings['bible']> }) => {
          patches.push(patch)
          saved = { ...saved, bible: { ...saved.bible, ...patch.bible } }
          return structuredClone(saved)
        }
      }
    }
    useStore.setState({ settings: settings(), translation: 'KJV' })
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('is written once, when it stops moving', async () => {
    for (const ref of ['John 4', 'John 5', 'John 6:2']) await useStore.getState().loadChapter(ref)
    expect(patches).toEqual([])
    await vi.advanceTimersByTimeAsync(1600)
    expect(patches).toEqual([{ bible: { lastChapter: 'John 6:2' } }])
  })

  it('is not written when it comes back to where it was', async () => {
    await useStore.getState().loadChapter('John 4')
    await useStore.getState().loadChapter('John 3')
    await vi.advanceTimersByTimeAsync(1600)
    expect(patches).toEqual([])
  })

  it('gives way to one written from elsewhere meanwhile', async () => {
    await useStore.getState().loadChapter('John 4')
    useStore.getState().handleEvent({ type: 'settings:changed', settings: settings({ lastChapter: 'Psalms 23' }) })
    await vi.advanceTimersByTimeAsync(1600)
    expect(patches).toEqual([])
    expect(useStore.getState().settings?.bible.lastChapter).toBe('Psalms 23')
  })
})

describe('a settings write already heard', () => {
  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window
  })

  it('keeps the settings the window holds', async () => {
    const held = settings()
    useStore.setState({ settings: held })
    ;(globalThis as unknown as { window: unknown }).window = {
      autosermon: { 'settings:patch': async () => structuredClone(held) }
    }
    await useStore.getState().patchSettings({ bible: { lastChapter: 'John 3' } })
    expect(useStore.getState().settings).toBe(held)
  })

  it('takes a change, keeping the sections that did not change', async () => {
    const held = settings()
    useStore.setState({ settings: held })
    const changed = structuredClone(held)
    changed.ui.thumbWidth = 300
    ;(globalThis as unknown as { window: unknown }).window = { autosermon: { 'settings:patch': async () => changed } }
    await useStore.getState().patchSettings({ ui: { thumbWidth: 300 } })
    const now = useStore.getState().settings!
    expect(now).not.toBe(held)
    expect(now.ui.thumbWidth).toBe(300)
    expect(now.bible).toBe(held.bible)
  })
})

describe('a shortcut hint', () => {
  it('names the key bound, and nothing when the shortcut is off or unbound', () => {
    const hotkeys = {
      slideSearch: { key: 'Shift+Alt+F', enabled: true },
      openSettings: { key: 'Mod+,', enabled: false },
      openAssistant: { key: '', enabled: true }
    }
    expect(hotkeyLabel(hotkeys, 'slideSearch')).toBe(keyLabel('Shift+Alt+F'))
    expect(hotkeyLabel(hotkeys, 'openSettings')).toBeNull()
    expect(hotkeyLabel(hotkeys, 'openAssistant')).toBeNull()
    expect(hotkeyLabel(hotkeys, 'missing')).toBeNull()
    expect(hotkeyLabel(null, 'slideSearch')).toBeNull()
  })
})
