/**
 * Two rules behind the Transcription settings.
 *
 * The longest paragraph follows the Silence timeout, and transcript history
 * is dropped when its settings change and on a timer, not only at launch.
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import { defaultSettings } from '../../src/shared/defaults'
import type { Settings } from '../../src/shared/types'
import { MAX_PARAGRAPH_SECONDS, longestParagraph } from '../../src/main/services/transcription/paragraphs'

vi.mock('electron', () => ({ dialog: {}, safeStorage: {}, app: { getPath: () => '' } }))
const { createSessionStore } = await import('../../src/main/services/transcription/sessions')

describe('longest paragraph', () => {
  it('is 25 seconds when the silence timeout is shorter', () => {
    expect(longestParagraph(8)).toBe(MAX_PARAGRAPH_SECONDS)
    expect(longestParagraph(25)).toBe(25)
  })

  it('follows the silence timeout when that is longer', () => {
    expect(longestParagraph(60)).toBe(60)
    expect(longestParagraph(120)).toBe(120)
  })
})

describe('transcript history retention', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
    delete process.env.AUTOSERMON_E2E
    delete process.env.AUTOSERMON_E2E_RETENTION_SWEEP_MS
  })

  const rig = (): {
    dir: string
    ctx: ServiceContext
    set: (patch: Partial<Settings['transcription']>) => void
    listeners: Array<(s: Settings) => void>
  } => {
    const root = mkdtempSync(join(tmpdir(), 'as-retention-'))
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
      listeners,
      set: (patch) => {
        settings = { ...settings, transcription: { ...settings.transcription, ...patch } }
        for (const cb of [...listeners]) cb(settings)
      }
    }
  }

  const session = (dir: string, id: string, daysOld: number): void => {
    const file = join(dir, `${id}.json`)
    writeFileSync(file, JSON.stringify({ id, title: id, startedAt: Date.now(), lines: [] }))
    const when = new Date(Date.now() - daysOld * 86_400_000)
    utimesSync(file, when, when)
  }

  const settle = async (): Promise<void> => {
    await vi.waitFor(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 80))
  }

  it('drops what is older than the period as soon as the period is shortened', async () => {
    const r = rig()
    r.set({ historyDays: 90 })
    session(r.dir, 'old', 40)
    session(r.dir, 'new', 2)
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    expect(readdirSync(r.dir).sort()).toEqual(['new.json', 'old.json'])

    r.set({ historyDays: 30 })
    // Until the files are gone, not a fixed wait: under a full run's load deleting took longer than 80 ms.
    await vi.waitFor(() => expect(readdirSync(r.dir)).toEqual(['new.json']), { timeout: 3000 })
    store.dispose()
  })

  it('deletes every saved transcript as soon as history is turned off', async () => {
    const r = rig()
    session(r.dir, 'a', 1)
    session(r.dir, 'b', 5)
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    expect(readdirSync(r.dir)).toHaveLength(2)

    r.set({ keepHistory: false })
    await vi.waitFor(() => expect(readdirSync(r.dir)).toEqual([]), { timeout: 3000 })
    expect((await store.list()).length).toBe(0)
    store.dispose()
  })

  it('leaves everything alone when a setting it does not read changes', async () => {
    const r = rig()
    session(r.dir, 'a', 100)
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    // Past the 90 day default: init already dropped it, so put one back and change something else.
    expect(existsSync(join(r.dir, 'a.json'))).toBe(false)
    session(r.dir, 'b', 100)
    r.set({ silenceTimeout: 30 })
    await settle()
    expect(existsSync(join(r.dir, 'b.json'))).toBe(true)
    store.dispose()
  })

  it('sweeps on a timer while the app stays open', async () => {
    process.env.AUTOSERMON_E2E = '1'
    process.env.AUTOSERMON_E2E_RETENTION_SWEEP_MS = '120'
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    session(r.dir, 'stale', 400)
    await vi.waitFor(() => expect(existsSync(join(r.dir, 'stale.json'))).toBe(false), { timeout: 3000 })
    store.dispose()
  })

  it('stops listening and sweeping once disposed', async () => {
    const r = rig()
    const store = createSessionStore(r.ctx, () => null)
    await store.init()
    expect(r.listeners).toHaveLength(1)
    store.dispose()
    expect(r.listeners).toHaveLength(0)
  })
})
