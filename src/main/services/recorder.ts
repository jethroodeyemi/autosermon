/**
 * Recorder.
 *
 * The renderer captures with `MediaRecorder` and streams the encoded blobs
 * through `recorder:writeChunk`; the main process owns the files, the clock and
 * the disk accounting. Chromium's MediaRecorder produces **WebM** (VP8/VP9 +
 * Opus), so that is the container and the extension we write — no remux, and we
 * never label the output as MP4.
 */
import { once } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import { access, mkdir, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { shell } from 'electron'
import type { ServiceContext, ServiceModule } from '../context'
import type { RecorderStatus } from '../../shared/types'
import type { DeviceInfo } from '../../shared/ipc'

type TrackKind = 'video' | 'audio'
type TrackState = 'idle' | 'recording' | 'paused'

interface Track {
  state: TrackState
  file: string | null
  stream: WriteStream | null
  /** Seconds banked from finished run segments. */
  accumulated: number
  /** Wall-clock ms the current run segment started. */
  segmentStart: number
  bytes: number
}

const DISK_TTL_MS = 5000
const LOW_DISK_BYTES = 2 * 1024 * 1024 * 1024

let ctx: ServiceContext | null = null
let statusTimer: ReturnType<typeof setInterval> | null = null
let lowDiskWarned = false

const newTrack = (): Track => ({
  state: 'idle',
  file: null,
  stream: null,
  accumulated: 0,
  segmentStart: 0,
  bytes: 0
})

const tracks: Record<TrackKind, Track> = { video: newTrack(), audio: newTrack() }

let disk = { free: 0, total: 0, at: 0 }

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/* ------------------------------------------------------------------ disk */

const outputRoot = (): string => {
  const folder = ctx?.settings().recorder.outputFolder.trim()
  return folder && folder.length > 0 ? folder : (ctx?.paths.recordings ?? '.')
}

const readDisk = async (): Promise<{ free: number; total: number }> => {
  const now = Date.now()
  if (now - disk.at < DISK_TTL_MS) return { free: disk.free, total: disk.total }
  try {
    const stats = await statfs(outputRoot())
    disk = {
      free: Number(stats.bavail) * Number(stats.bsize),
      total: Number(stats.blocks) * Number(stats.bsize),
      at: now
    }
  } catch {
    // statfs is unavailable on some platforms/filesystems — report unknown
    // rather than failing the status call.
    disk = { free: 0, total: 0, at: now }
  }
  return { free: disk.free, total: disk.total }
}

/* --------------------------------------------------------------- naming */

const sanitize = (name: string): string => {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .replace(/ /g, '-')
    .slice(0, 60)
  return cleaned.length > 0 ? cleaned : 'Service'
}

const stamp = (d = new Date()): string => {
  const p = (n: number): string => (n < 10 ? `0${n}` : String(n))
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(
    d.getMinutes()
  )}-${p(d.getSeconds())}`
}

const sessionName = (): string => {
  const title = ctx?.services.transcription?.currentSession()?.title
  return sanitize(title && title.trim().length > 0 ? title : 'Service')
}

const baseName = (): string => {
  const cfg = ctx?.settings().recorder
  const ts = stamp()
  if (cfg?.naming === 'session-timestamp' && cfg.includeSessionName) return `${sessionName()}-${ts}`
  return ts
}

const exists = async (path: string): Promise<boolean> => {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** Resolve a free path under `<output>/<kind>/`, adding -2, -3 … on collision. */
const nextFreePath = async (kind: TrackKind): Promise<string> => {
  const dir = join(outputRoot(), kind === 'video' ? 'video' : 'audio')
  await mkdir(dir, { recursive: true })
  const base = baseName()
  let candidate = join(dir, `${base}.webm`)
  let n = 2
  while (await exists(candidate)) {
    candidate = join(dir, `${base}-${n}.webm`)
    n += 1
  }
  return candidate
}

/* --------------------------------------------------------------- status */

const elapsedOf = (t: Track): number => {
  const live = t.state === 'recording' ? (Date.now() - t.segmentStart) / 1000 : 0
  return Math.max(0, Math.floor(t.accumulated + live))
}

const buildStatus = (free: number, total: number): RecorderStatus => ({
  video: { state: tracks.video.state, elapsed: elapsedOf(tracks.video), file: tracks.video.file },
  audio: { state: tracks.audio.state, elapsed: elapsedOf(tracks.audio), file: tracks.audio.file },
  diskFree: free,
  diskTotal: total
})

const anyActive = (): boolean => tracks.video.state !== 'idle' || tracks.audio.state !== 'idle'

const emitStatus = async (): Promise<void> => {
  if (!ctx) return
  const { free, total } = await readDisk()
  const status = buildStatus(free, total)
  ctx.emit({ type: 'recorder:status', status })
  ctx.services.server?.broadcast('recorder', status)
  if (!lowDiskWarned && anyActive() && free > 0 && free < LOW_DISK_BYTES) {
    lowDiskWarned = true
    ctx.toast('warn', 'Less than 2 GB of disk space left — the recording may stop early.')
  }
}

const syncTicker = (): void => {
  if (anyActive() && !statusTimer) {
    statusTimer = setInterval(() => void emitStatus(), 1000)
  } else if (!anyActive() && statusTimer) {
    clearInterval(statusTimer)
    statusTimer = null
  }
}

/* --------------------------------------------------------- start / stop */

const targets = (what: 'video' | 'audio' | 'both'): TrackKind[] =>
  what === 'both' ? ['video', 'audio'] : [what]

const startTrack = async (kind: TrackKind): Promise<void> => {
  if (!ctx) return
  const track = tracks[kind]
  if (track.state !== 'idle') return
  const path = await nextFreePath(kind)
  const stream = createWriteStream(path)
  stream.on('error', (err) => {
    ctx?.toast('error', `${kind === 'video' ? 'Video' : 'Audio'} recording failed: ${errorText(err)}`)
    track.stream = null
    track.state = 'idle'
    syncTicker()
    void emitStatus()
  })
  track.stream = stream
  track.file = path
  track.bytes = 0
  track.accumulated = 0
  track.segmentStart = Date.now()
  track.state = 'recording'
}

const closeStream = async (track: Track): Promise<void> => {
  const stream = track.stream
  track.stream = null
  if (!stream) return
  await new Promise<void>((resolve) => {
    let settled = false
    const guard = setTimeout(() => finish(), 5000)
    guard.unref()
    function finish(): void {
      if (settled) return
      settled = true
      clearTimeout(guard)
      resolve()
    }
    stream.once('error', finish)
    stream.once('close', finish)
    stream.end(finish)
  })
}

const stopTrack = async (kind: TrackKind): Promise<void> => {
  const track = tracks[kind]
  if (track.state === 'idle' && !track.stream) return
  if (track.state === 'recording') track.accumulated += (Date.now() - track.segmentStart) / 1000
  track.state = 'idle'
  const file = track.file
  const bytes = track.bytes
  await closeStream(track)
  if (file && bytes > 0) {
    ctx?.toast('success', `Saved ${kind} recording: ${file}`)
  } else if (file && bytes === 0) {
    ctx?.toast('warn', `The ${kind} recording captured no data — check the selected device.`)
  }
}

/** Copy the incoming chunk; `Buffer.from(ArrayBuffer)` would alias renderer memory. */
const toBuffer = (chunk: ArrayBuffer): Buffer => {
  const value: unknown = chunk
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView
    return Buffer.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
  }
  return Buffer.from(new Uint8Array(chunk))
}

const mod: ServiceModule = {
  name: 'recorder',

  register(context: ServiceContext): void {
    ctx = context

    context.handle('recorder:start', async (what) => {
      lowDiskWarned = false
      for (const kind of targets(what)) {
        try {
          await startTrack(kind)
        } catch (err) {
          context.toast('error', `Could not start the ${kind} recording: ${errorText(err)}`)
        }
      }
      syncTicker()
      await emitStatus()
    })

    context.handle('recorder:stop', async (what) => {
      for (const kind of targets(what)) {
        try {
          await stopTrack(kind)
        } catch (err) {
          context.toast('error', `Could not close the ${kind} recording: ${errorText(err)}`)
        }
      }
      syncTicker()
      await emitStatus()
    })

    context.handle('recorder:pause', async (what) => {
      const track = tracks[what]
      if (track.state === 'recording') {
        track.accumulated += (Date.now() - track.segmentStart) / 1000
        track.state = 'paused'
      } else if (track.state === 'paused') {
        track.segmentStart = Date.now()
        track.state = 'recording'
      }
      await emitStatus()
    })

    context.handle('recorder:writeChunk', async (what, chunk) => {
      const track = tracks[what]
      const stream = track.stream
      if (!stream || stream.destroyed) return
      const buf = toBuffer(chunk)
      if (buf.length === 0) return
      track.bytes += buf.length
      try {
        if (!stream.write(buf)) await once(stream, 'drain')
      } catch (err) {
        context.toast('error', `Writing the ${what} recording failed: ${errorText(err)}`)
        track.state = 'idle'
        await closeStream(track)
        syncTicker()
      }
    })

    context.handle('recorder:status', async () => {
      const { free, total } = await readDisk()
      return buildStatus(free, total)
    })

    context.handle('recorder:openFolder', async () => {
      const dir = outputRoot()
      try {
        await mkdir(dir, { recursive: true })
        const err = await shell.openPath(dir)
        if (err) context.toast('error', `Could not open the recordings folder: ${err}`)
      } catch (err) {
        context.toast('error', `Could not open the recordings folder: ${errorText(err)}`)
      }
    })

    // Device enumeration lives in the renderer (navigator.mediaDevices); this
    // exists so callers get an empty list instead of an exception.
    context.handle('recorder:devices', async (): Promise<DeviceInfo[]> => [])
  },

  async dispose(): Promise<void> {
    if (statusTimer) clearInterval(statusTimer)
    statusTimer = null
    for (const kind of ['video', 'audio'] as TrackKind[]) {
      const track = tracks[kind]
      if (track.state === 'recording') track.accumulated += (Date.now() - track.segmentStart) / 1000
      track.state = 'idle'
      await closeStream(track)
    }
    ctx = null
  }
}

export default mod
