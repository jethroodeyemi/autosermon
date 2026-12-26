/**
 * Transcript history.
 *
 * One JSON document per session at `paths.transcripts/<id>.json`, written
 * atomically (tmp + rename) and debounced so a long sermon does not hammer the
 * disk. Retention follows `settings.transcription.keepHistory` / `historyDays`:
 * applied at startup, when either changes, and once an hour.
 */
import { tr, trn, trx, appLocale } from '../../../shared/i18n'
import { shownRef } from '../../../shared/book-name'
import { wordCount } from '../../../shared/words'
import { dialog } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { SaveDialogResult } from '../../../shared/ipc'
import type { ServiceContext } from '../../context'
import { renameWhenFree } from '../../rename'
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

  const out: string[] = [`# ${session.title}`, '', started.toLocaleString(appLocale())]
  if (minutes) out.push(trn(minutes, '{n} minute', '{n} minutes'))
  out.push('')

  const points = session.notes.filter((n) => n.type === 'point' || n.type === 'summary')
  if (points.length) {
    out.push(`## ${tr('Outline')}`, '')
    for (const note of points) out.push(`- ${note.text.trim()}`)
    out.push('')
  }

  const quotes = session.notes.filter((n) => n.type === 'quote')
  if (quotes.length) {
    out.push(`## ${tr('Quotes')}`, '')
    for (const note of quotes) out.push(`> ${note.text.trim()}`, '')
  }

  const applications = session.notes.filter((n) => n.type === 'application')
  if (applications.length) {
    out.push(`## ${trx('sermon notes', 'Application')}`, '')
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
    out.push(`## ${tr('Scripture')}`, '')
    for (const hit of scripture) {
      const text = hit.verses.map((v) => v.text).join(' ').replace(/\s+/g, ' ').trim()
      out.push(`### ${shownRef(hit.ref, hit.verses)}`, '')
      if (text) out.push(text, '')
      if (hit.sourceText) out.push(`*${tr('Said as:')}* “${hit.sourceText.trim()}”`, '')
    }
  }

  out.push(`## ${tr('Transcript')}`, '')
  for (const line of session.lines) {
    if (line.text.trim()) out.push(`**[${clock(line.t)}]** ${line.text.trim()}`, '')
  }

  return out.join(NL)
}

export const toSrt = (session: TranscriptSession): string => {
  const lines = session.lines.filter((line) => line.text.trim())
  const cues = lines.map((line, i) => {
    const words = wordCount(line.text)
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
      title: typeof bag.title === 'string' ? bag.title : tr('Session')
    }
  } catch {
    return null
  }
}

/**
 * The first line of each file this store writes: what Transcript history
 * lists, ahead of the session itself. Files from 1.0.7 and earlier have none
 * and are read in full.
 *
 * Counting a transcript's lines meant parsing all of it, so opening the
 * history read and parsed every stored service in full — 30 or 40 of them,
 * half a megabyte each, on the process that answers every slide click. The
 * listing is read from the first few kilobytes instead. It is an extra key
 * that every version's reader ignores, and stringified JSON has no raw line
 * breaks, so the one after it marks where it ends.
 */
const LISTING = '{"listing":'
const LISTING_BYTES = 4096

const withListing = (summary: SessionSummary, json: string): string =>
  `${LISTING}${JSON.stringify(summary)},\n${json.slice(1)}`

const readListing = (head: string): SessionSummary | null => {
  const end = head.indexOf('\n')
  if (end < 0 || !head.startsWith(LISTING) || head[end - 1] !== ',') return null
  try {
    const bag = JSON.parse(head.slice(LISTING.length, end - 1)) as Partial<SessionSummary> | null
    if (!bag || typeof bag.id !== 'string' || typeof bag.title !== 'string') return null
    if (typeof bag.startedAt !== 'number' || typeof bag.lines !== 'number') return null
    return { id: bag.id, title: bag.title, startedAt: bag.startedAt, lines: bag.lines }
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
  /** Deleted by the operator: a summary still out for one must not write it back. */
  const removed = new Set<Id>()
  let index: Map<Id, SessionSummary> | null = null
  let timer: NodeJS.Timeout | null = null
  let writing: Promise<void> = Promise.resolve()

  const summarise = (session: TranscriptSession): SessionSummary => ({
    id: session.id,
    title: session.title,
    startedAt: session.startedAt,
    lines: session.lines.length
  })

  const writeAtomic = async (id: Id, json: string, summary: SessionSummary): Promise<void> => {
    const target = fileFor(id)
    const tmp = `${target}.tmp`
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(tmp, json, 'utf8')
    await renameWhenFree(tmp, target)
    // Deleted while this write was under way: the delete stands.
    if (removed.has(id)) {
      await fs.rm(target, { force: true })
      return
    }
    index?.set(id, summary)
  }

  /*
   * The snapshot is taken here, once per write, not once per save.
   *
   * `save` runs on every word the recogniser hears, provisional ones included,
   * and it used to deep-clone the whole session each time — every line and
   * every detection of a two-hour service, several times a second, on the
   * process that answers every slide click. Stringifying is synchronous, so
   * the text taken here is as consistent a copy as the clone was, and the
   * live session can go on changing while the file is written.
   */
  const drain = async (): Promise<void> => {
    const batch = [...pending.values()].map((session) => {
      const summary = summarise(session)
      return { id: session.id, json: withListing(summary, JSON.stringify(session)), summary }
    })
    pending.clear()
    for (const write of batch) {
      try {
        await writeAtomic(write.id, write.json, write.summary)
      } catch (err) {
        ctx.toast('error', tr('Could not save the transcript: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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

  const listingOf = async (file: string): Promise<SessionSummary | null> => {
    const handle = await fs.open(file, 'r')
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(LISTING_BYTES), 0, LISTING_BYTES, 0)
      const listed = readListing(buffer.toString('utf8', 0, bytesRead))
      if (listed) return listed
    } finally {
      await handle.close()
    }
    // Written by 1.0.7 or earlier, or a title too long for the first few kilobytes.
    const session = parseSession(await fs.readFile(file, 'utf8'))
    return session ? summarise(session) : null
  }

  /**
   * The history list, kept in step with the folder.
   *
   * It is kept between openings, and between the hourly sweeps that used to
   * throw it away, so only a file it has not seen yet is read; one that has
   * gone is dropped. Writes and deletes here update it as they happen.
   */
  const syncIndex = async (): Promise<Map<Id, SessionSummary>> => {
    const known = index ?? new Map<Id, SessionSummary>()
    index = known
    let names: string[] = []
    try {
      names = await fs.readdir(dir)
    } catch {
      known.clear()
      return known
    }
    const present = new Set<Id>()
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -'.json'.length)
      present.add(id)
      if (known.has(id)) continue
      try {
        const listed = await listingOf(path.join(dir, name))
        // Gone by the time it was read, or deleted while it was: the delete stands.
        if (listed && !removed.has(id)) known.set(id, listed)
      } catch {
        /* skip unreadable file */
      }
    }
    for (const id of [...known.keys()]) if (!present.has(id)) known.delete(id)
    return known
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
        // The history list stays: it drops what has gone the next time it is read (syncIndex).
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
      } catch (err) {
        ctx.toast('warn', tr('Could not open the transcript history: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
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
      if (!ctx.settings().transcription.keepHistory || removed.has(session.id)) return
      // The session itself, not a copy: the write takes its snapshot (see drain).
      pending.set(session.id, session)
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
      const rows = new Map(await syncIndex())
      const live = liveSession()
      if (live) rows.set(live.id, summarise(live))
      for (const queued of pending.values()) rows.set(queued.id, summarise(queued))
      return [...rows.values()].sort((a, b) => b.startedAt - a.startedAt)
    },

    get: getSession,

    async remove(id: Id): Promise<void> {
      removed.add(id)
      pending.delete(id)
      index?.delete(id)
      try {
        await fs.rm(fileFor(id), { force: true })
        await fs.rm(`${fileFor(id)}.tmp`, { force: true })
      } catch (err) {
        ctx.toast('error', tr('Could not delete the transcript: {reason}', { reason: err instanceof Error ? err.message : String(err) }))
      }
    },

    async exportSession(id: Id, format: TranscriptExportFormat): Promise<SaveDialogResult> {
      const session = await getSession(id)
      if (!session) {
        ctx.toast('error', tr('That transcript is no longer available.'))
        return { canceled: true, path: null }
      }
      const win = ctx.mainWindow()
      // The summary is Markdown; the rest are named after themselves.
      const extension = format === 'summary' ? 'md' : format
      const options = {
        title: format === 'summary' ? tr('Export service summary') : tr('Export transcript'),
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
          format === 'summary'
            ? tr('Summary exported to {file}.', { file: path.basename(target) })
            : tr('Transcript exported to {file}.', { file: path.basename(target) })
        )
        return { canceled: false, path: target }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        ctx.toast('error', tr('Export failed: {reason}', { reason: message }))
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
