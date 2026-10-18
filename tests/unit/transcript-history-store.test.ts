/**
 * Transcript history over a long service, and AI notes at the end of one.
 *
 * Saving takes no copy (the write does), the history list is read from each
 * file's first line and kept between openings, and a summary that comes back
 * after "+ New session" goes to the session it was made from.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import type { AiNote, Settings, TranscriptSession } from '../../src/shared/types'

vi.mock('electron', () => ({ dialog: {}, safeStorage: {}, app: { getPath: () => '' } }))
const { createSessionStore } = await import('../../src/main/services/transcription/sessions')
const { createNotes } = await import('../../src/main/services/transcription/notes')

const roots: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const rig = (): { dir: string; ctx: ServiceContext; set: (patch: Partial<Settings['transcription']>) => void } => {
  const root = mkdtempSync(join(tmpdir(), 'as-history-'))
  roots.push(root)
  const dir = join(root, 'transcripts')
  mkdirSync(dir)
  let settings: Settings = defaultSettings()
  const listeners: Array<(s: Settings) => void> = []
  const ctx = {
    paths: { transcripts: dir },
    settings: () => settings,
    onSettingsChanged: (cb: (s: Settings) => void) => {
      listeners.push(cb)
      return () => listeners.splice(listeners.indexOf(cb), 1)
    },
    toast: () => undefined
  } as unknown as ServiceContext
  return {
    dir,
    ctx,
    set: (patch) => {
      settings = { ...settings, transcription: { ...settings.transcription, ...patch } }
      for (const cb of [...listeners]) cb(settings)
    }
  }
}

const session = (id: string, lines = 0): TranscriptSession => ({
  id,
  startedAt: Date.now(),
  endedAt: null,
  lines: Array.from({ length: lines }, (_, i) => ({ id: `${id}-${i}`, t: i, text: `line ${i}`, final: true })),
  detections: [],
  notes: [],
  title: `Service ${id}`
})

/** A file as 1.0.7 wrote it: the session alone. */
const oldFile = (dir: string, s: TranscriptSession): void => writeFileSync(join(dir, `${s.id}.json`), JSON.stringify(s))

describe('transcript history writes', () => {
  it('takes no copy when saving, and writes what the session holds by then', async () => {
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    const live = session('live', 1)
    const stringify = vi.spyOn(JSON, 'stringify')
    store.save(live)
    store.save(live)
    expect(stringify).not.toHaveBeenCalled()
    stringify.mockRestore()

    live.lines.push({ id: 'late', t: 9, text: 'said after the save', final: true })
    await store.flush()
    const raw = readFileSync(join(r.dir, 'live.json'), 'utf8')
    const written = JSON.parse(raw) as TranscriptSession & { listing: unknown }
    expect(written.lines.map((l) => l.text)).toEqual(['line 0', 'said after the save'])
    expect(written.listing).toEqual({ id: 'live', title: 'Service live', startedAt: live.startedAt, lines: 2 })
    expect(raw.split('\n')).toHaveLength(2)
    store.dispose()
  })

  it('reads back a session it wrote, without the listing', async () => {
    const r = rig()
    const writer = createSessionStore(r.ctx, () => null)
    writer.save(session('a', 3))
    await writer.flush()
    const reader = createSessionStore(r.ctx, () => null)
    const back = await reader.get('a')
    expect(back?.lines).toHaveLength(3)
    expect(back && 'listing' in back).toBe(false)
  })

  it('does not write back a transcript deleted while its write was queued', async () => {
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    const s = session('gone', 1)
    store.save(s)
    await store.remove('gone')
    store.save(s)
    await store.flush()
    expect(await store.get('gone')).toBeNull()
    expect((await store.list()).map((row) => row.id)).toEqual([])
  })
})

describe('transcript history list', () => {
  it('lists from the first line, and reads a file from 1.0.7 in full', async () => {
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    oldFile(r.dir, session('old', 4))
    // The listing is believed over the body: proof the body was not read.
    const body = JSON.stringify(session('new', 0))
    const listing = JSON.stringify({ id: 'new', title: 'Listed', startedAt: 5, lines: 7 })
    writeFileSync(join(r.dir, 'new.json'), `{"listing":${listing},\n${body.slice(1)}`)

    const rows = await store.list()
    expect(rows.find((row) => row.id === 'old')).toMatchObject({ title: 'Service old', lines: 4 })
    expect(rows.find((row) => row.id === 'new')).toMatchObject({ title: 'Listed', lines: 7 })
  })

  it('keeps the list through a sweep, reading only what is new and dropping what has gone', async () => {
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    oldFile(r.dir, session('kept', 2))
    oldFile(r.dir, session('dropped', 1))
    expect((await store.list()).map((row) => row.id).sort()).toEqual(['dropped', 'kept'])

    // Unreadable now: if the list read it again it would vanish from it.
    writeFileSync(join(r.dir, 'kept.json'), 'not json')
    rmSync(join(r.dir, 'dropped.json'))
    oldFile(r.dir, session('added', 5))
    r.set({ historyDays: 30 })
    await vi.waitFor(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 50))

    const rows = await store.list()
    expect(rows.map((row) => row.id).sort()).toEqual(['added', 'kept'])
    expect(rows.find((row) => row.id === 'kept')?.lines).toBe(2)
    store.dispose()
  })
})

describe('AI notes at the end of a session', () => {
  const notesRig = (): {
    ctx: ServiceContext
    calls: Array<{ system: string; answer: (text: string) => void }>
  } => {
    const settings = defaultSettings()
    settings.bible.aiNotes.enabled = true
    const calls: Array<{ system: string; answer: (text: string) => void }> = []
    const ai = {
      configured: () => true,
      defaults: () => ({ provider: 'openai', model: 'test' }),
      complete: (req: { messages: Array<{ content: string }> }) =>
        new Promise<{ text: string }>((resolve) => {
          calls.push({
            system: req.messages[0].content,
            answer: (text) => resolve({ text: JSON.stringify({ notes: [{ text, type: 'point' }] }) })
          })
        })
    }
    const ctx = { settings: () => settings, services: { ai } } as unknown as ServiceContext
    return { ctx, calls }
  }

  const words = (n: number): string => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')

  it('puts a summary that answers after "+ New session" into the session it was made from', async () => {
    const { ctx, calls } = notesRig()
    const got: Record<string, AiNote[]> = { first: [], second: [] }
    let current = 'first'
    const notes = createNotes(ctx, () => {
      const target = current
      return (note) => got[target].push(note)
    })
    notes.push(words(30))
    const flushed = notes.flush()
    expect(calls).toHaveLength(1)

    notes.reset()
    current = 'second'
    calls[0].answer('Grace is a gift.')
    await flushed
    expect(got.first.map((n) => n.text)).toEqual(['Grace is a gift.'])
    expect(got.second).toEqual([])
    notes.dispose()
  })

  it('summarises what was said since a summary already out, after it, for the same session', async () => {
    const { ctx, calls } = notesRig()
    const got: Record<string, AiNote[]> = { first: [], second: [] }
    let current = 'first'
    const notes = createNotes(ctx, () => {
      const target = current
      return (note) => got[target].push(note)
    })
    // Enough words to start a summary at once.
    notes.push(words(130))
    expect(calls).toHaveLength(1)
    notes.push(words(30))
    const flushed = notes.flush()
    notes.reset()
    current = 'second'
    expect(calls).toHaveLength(1)

    calls[0].answer('Grace is a gift.')
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    // The first session's own notes so far, not the new session's empty list.
    expect(calls[1].system).toContain('Grace is a gift.')
    calls[1].answer('Faith comes by hearing.')
    await flushed
    expect(got.first.map((n) => n.text)).toEqual(['Grace is a gift.', 'Faith comes by hearing.'])
    expect(got.second).toEqual([])
    notes.dispose()
  })
})
