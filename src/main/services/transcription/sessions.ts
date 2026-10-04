/**
 * Transcript history.
 *
 * One JSON document per session at `paths.transcripts/<id>.json`, written
 * atomically (tmp + rename) and debounced so a long sermon does not hammer the
 * disk. Retention follows `settings.transcription.keepHistory` / `historyDays`:
 * applied at startup, when either changes, and once an hour.
 */
import { dialog } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { SaveDialogResult } from '../../../shared/ipc'
import type { ServiceContext } from '../../context'
import type { Id, TranscriptExportFormat, TranscriptSession } from '../../../shared/types'
import os from 'node:os'

const DEBOUNCE_MS = 1500

/** How often transcripts past the retention period are dropped while the app stays open. */
const RETENTION_SWEEP_MS = 60 * 60 * 1000

export interface SessionSummary {
  id: Id
  title: string
  startedAt: number
  lines: number
}

export interface SessionStore {
  /** Applies the retention policy now and keeps applying it. Safe to call once at startup. */
  init: () => Promise<void>
  /** Queue a debounced atomic write. */
  save: (session: TranscriptSession) => void
  /** Write anything still queued. */
  flush: () => Promise<void>
  list: () => Promise<SessionSummary[]>
  get: (id: Id) => Promise<TranscriptSession | null>
  remove: (id: Id) => Promise<void>
  exportSession: (id: Id, format: TranscriptExportFormat) => Promise<SaveDialogResult>
  dispose: () => void
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0')

const clock = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad(m, 2)}:${pad(s, 2)}` : `${pad(m, 2)}:${pad(s, 2)}`
}

const srtTime = (seconds: number): string => {
  const ms = Math.max(0, Math.round(seconds * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(ms % 1000, 3)}`
}

const safeName = (title: string): string =>
  (title || 'transcript').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80)

export const toTxt = (session: TranscriptSession): string => {
  const head = [
    session.title,
    new Date(session.startedAt).toLocaleString(),
    ''.padEnd(Math.max(8, session.title.length), '-'),
    ''
  ]
  const body = session.lines
    .filter((line) => line.text.trim())
    .map((line) => `[${clock(line.t)}] ${line.text.trim()}`)
  return [...head, ...body, ''].join('\n')
}

/**
 * The service summary — the Pro tier's "advanced export".
 *
 * A transcript is a wall of text. This is the document someone actually files
 * after a Sunday: what was preached, the scripture that came up with the
 * wording it came up in, the points the notes engine pulled out, and only then
 * the transcript itself. Markdown so it opens anywhere and pastes into a
 * newsletter without a converter.
 */
const NL = String.fromCharCode(10)

export const toSummary = (session: TranscriptSession): string => {
  const started = new Date(session.startedAt)
  const minutes = session.endedAt
    ? Math.max(1, Math.round((session.endedAt - session.startedAt) / 60_000))
    : null

  const out: string[] = [`# ${session.title}`, '', started.toLocaleString()]
  if (minutes) out.push(`${minutes} minute${minutes === 1 ? '' : 's'}`)
  out.push('')

  const points = session.notes.filter((n) => n.type === 'point' || n.type === 'summary')
  if (points.length) {
    out.push('## Outline', '')
    for (const note of points) out.push(`- ${note.text.trim()}`)
    out.push('')
  }

  const quotes = session.notes.filter((n) => n.type === 'quote')
  if (quotes.length) {
    out.push('## Quotes', '')
    for (const note of quotes) out.push(`> ${note.text.trim()}`, '')
  }

  const applications = session.notes.filter((n) => n.type === 'application')
  if (applications.length) {
    out.push('## Application', '')
    for (const note of applications) out.push(`- ${note.text.trim()}`)
    out.push('')
  }

  // Each reference once, in the order it was first raised.
  const seen = new Set<string>()
  const scripture = session.detections.filter((d) => {
    if (!d.ref || seen.has(d.ref)) return false
    seen.add(d.ref)
    return true
  })
  if (scripture.length) {
    out.push('## Scripture', '')
    for (const hit of scripture) {
      const text = hit.verses.map((v) => v.text).join(' ').replace(/\s+/g, ' ').trim()
      out.push(`### ${hit.ref}`, '')
      if (text) out.push(text, '')
      if (hit.sourceText) out.push(`*Said as:* “${hit.sourceText.trim()}”`, '')
    }
  }

  out.push('## Transcript', '')
  for (const line of session.lines) {
    if (line.text.trim()) out.push(`**[${clock(line.t)}]** ${line.text.trim()}`, '')
  }

  return out.join(NL)
}

export const toSrt = (session: TranscriptSession): string => {
  const lines = session.lines.filter((line) => line.text.trim())
  const cues = lines.map((line, i) => {
    const words = line.text.trim().split(/\s+/).length
    const natural = Math.max(1.5, words / 2.6)
    const next = lines[i + 1]
    const end = next ? Math.max(line.t + 0.4, Math.min(next.t, line.t + natural)) : line.t + natural
    return `${i + 1}\n${srtTime(line.t)} --> ${srtTime(end)}\n${line.text.trim()}\n`
  })
  return cues.join('\n')
}

const parseSession = (raw: string): TranscriptSession | null => {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const bag = parsed as Partial<TranscriptSession>
    if (typeof bag.id !== 'string' || !Array.isArray(bag.lines)) return null
    return {
      id: bag.id,
      startedAt: typeof bag.startedAt === 'number' ? bag.startedAt : Date.now(),
      endedAt: typeof bag.endedAt === 'number' ? bag.endedAt : null,
      lines: bag.lines,
      detections: Array.isArray(bag.detections) ? bag.detections : [],
      notes: Array.isArray(bag.notes) ? bag.notes : [],
      title: typeof bag.title === 'string' ? bag.title : 'Session'
    }
  } catch {
    return null
  }
}

export const createSessionStore = (
  ctx: ServiceContext,
  liveSession: () => TranscriptSession | null
): SessionStore => {
  const dir = ctx.paths.transcripts
  const fileFor = (id: Id): string => path.join(dir, `${id}.json`)

  const pending = new Map<Id, TranscriptSession>()
  let index: Map<Id, SessionSummary> | null = null
  let timer: NodeJS.Timeout | null = null
  let writing: Promise<void> = Promise.resolve()

  const summarise = (session: TranscriptSession): SessionSummary => ({
    id: session.id,
    title: session.title,
    startedAt: session.startedAt,
    lines: session.lines.length
  })

  const writeAtomic = async (session: TranscriptSession): Promise<void> => {
    const target = fileFor(session.id)
    const tmp = `${target}.tmp`
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(tmp, JSON.stringify(session), 'utf8')
    await fs.rename(tmp, target)
    index?.set(session.id, summarise(session))
  }

  const drain = async (): Promise<void> => {
    const batch = [...pending.values()]
    pending.clear()
    for (const session of batch) {
      try {
        await writeAtomic(session)
      } catch (err) {
        ctx.toast('error', `Could not save the transcript: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  const getSession = async (id: Id): Promise<TranscriptSession | null> => {
    const live = liveSession()
    if (live && live.id === id) return live
    const queued = pending.get(id)
    if (queued) return queued
    try {
      return parseSession(await fs.readFile(fileFor(id), 'utf8'))
    } catch {
      return null
    }
  }

  const buildIndex = async (): Promise<Map<Id, SessionSummary>> => {
    const built = new Map<Id, SessionSummary>()
    let names: string[] = []
    try {
      names = await fs.readdir(dir)
    } catch {
      return built
    }
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const session = parseSession(await fs.readFile(path.join(dir, name), 'utf8'))
        if (session) built.set(session.id, summarise(session))
      } catch {
        /* skip unreadable file */
      }
    }
    return built
  }

  /**
   * Deletes what the settings say to drop: everything with history off,
   * otherwise what is older than the retention period.
   *
   * It ran only when the app started, so turning history off or shortening the
   * period changed nothing until the next launch, and then deleted everything
   * at once with nothing said. Now it runs when either setting changes and
   * once an hour, so the page does what it says when it is used.
   */
  let sweeping: Promise<void> = Promise.resolve()
  const applyRetention = (): Promise<void> => {
    sweeping = sweeping.then(async () => {
      const { keepHistory, historyDays } = ctx.settings().transcription
      // Turned off with a write still queued: it would land after the delete below.
      if (!keepHistory) pending.clear()
      try {
        await fs.mkdir(dir, { recursive: true })
        const names = await fs.readdir(dir)
        const cutoff = Date.now() - Math.max(1, historyDays) * 86_400_000
        for (const name of names) {
          const file = path.join(dir, name)
          if (name.endsWith('.tmp')) {
            // Left by a write that never finished; a write under way here is renamed within a moment.
            const stale = await fs.stat(file).then((s) => Date.now() - s.mtimeMs > 60_000, () => false)
            if (stale) await fs.rm(file, { force: true })
            continue
          }
          if (!name.endsWith('.json')) continue
          if (!keepHistory) {
            await fs.rm(file, { force: true })
            continue
          }
          const stat = await fs.stat(file)
          if (stat.mtimeMs < cutoff) await fs.rm(file, { force: true })
        }
        index = null
      } catch (err) {
        ctx.toast('warn', `Could not open the transcript history: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
    return sweeping
  }

  let stopWatching: (() => void) | null = null

  return {
    async init(): Promise<void> {
      await applyRetention()
      stopWatching?.()
      let keep = ctx.settings().transcription.keepHistory
      let days = ctx.settings().transcription.historyDays
      const unsubscribe = ctx.onSettingsChanged((next) => {
        const t = next.transcription
        if (t.keepHistory === keep && t.historyDays === days) return
        keep = t.keepHistory
        days = t.historyDays
        void applyRetention()
      })
      const sweepMs =
        process.env.AUTOSERMON_E2E === '1'
          ? Number(process.env.AUTOSERMON_E2E_RETENTION_SWEEP_MS) || RETENTION_SWEEP_MS
          : RETENTION_SWEEP_MS
      const sweeper = setInterval(() => void applyRetention(), sweepMs)
      sweeper.unref?.()
      stopWatching = () => {
        unsubscribe()
        clearInterval(sweeper)
        stopWatching = null
      }
    },

    save(session: TranscriptSession): void {
      if (!ctx.settings().transcription.keepHistory) return
      // Snapshot: the live session keeps mutating while the write is queued.
      pending.set(session.id, JSON.parse(JSON.stringify(session)) as TranscriptSession)
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        writing = writing.then(drain).catch(() => undefined)
      }, DEBOUNCE_MS)
    },

    async flush(): Promise<void> {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      writing = writing.then(drain).catch(() => undefined)
      await writing
    },

    async list(): Promise<SessionSummary[]> {
      if (!index) index = await buildIndex()
      const rows = new Map(index)
      const live = liveSession()
      if (live) rows.set(live.id, summarise(live))
      for (const queued of pending.values()) rows.set(queued.id, summarise(queued))
      return [...rows.values()].sort((a, b) => b.startedAt - a.startedAt)
    },

    get: getSession,

    async remove(id: Id): Promise<void> {
      pending.delete(id)
      index?.delete(id)
      try {
        await fs.rm(fileFor(id), { force: true })
        await fs.rm(`${fileFor(id)}.tmp`, { force: true })
      } catch (err) {
        ctx.toast('error', `Could not delete the transcript: ${err instanceof Error ? err.message : String(err)}`)
      }
    },

    async exportSession(id: Id, format: TranscriptExportFormat): Promise<SaveDialogResult> {
      const session = await getSession(id)
      if (!session) {
        ctx.toast('error', 'That transcript is no longer available.')
        return { canceled: true, path: null }
      }
      const win = ctx.mainWindow()
      // The summary is Markdown; the rest are named after themselves.
      const extension = format === 'summary' ? 'md' : format
      const options = {
        title: format === 'summary' ? 'Export service summary' : 'Export transcript',
        defaultPath: `${safeName(session.title)}.${extension}`,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }]
      }

      // Under the E2E harness there is nobody to answer an OS dialog, so it
      // would block the main process until the test timed out. Write to a
      // deterministic path instead, matching what library.ts does.
      let target: string
      if (process.env.AUTOSERMON_E2E === '1') {
        const dir = path.join(os.tmpdir(), 'autosermon-e2e-out')
        await fs.mkdir(dir, { recursive: true })
        target = path.join(dir, `${safeName(session.title)}.${extension}`)
      } else {
        const result = win
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return { canceled: true, path: null }
        target = result.filePath
      }

      const body =
        format === 'json'
          ? JSON.stringify(session, null, 2)
          : format === 'srt'
            ? toSrt(session)
            : format === 'summary'
              ? toSummary(session)
              : toTxt(session)
      try {
        await fs.writeFile(target, body, 'utf8')
        ctx.toast(
          'success',
          `${format === 'summary' ? 'Summary' : 'Transcript'} exported to ${path.basename(target)}.`
        )
        return { canceled: false, path: target }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        ctx.toast('error', `Export failed: ${message}`)
        return { canceled: true, path: null }
      }
    },

    dispose(): void {
      stopWatching?.()
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }
  }
}
