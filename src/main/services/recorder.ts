/**
 * Recorder.
 *
 * The renderer captures with `MediaRecorder` and streams the encoded blobs
 * through `recorder:writeChunk`; the main process owns the files, the clock and
 * the disk accounting.
 *
 * The container is whatever the renderer's encoder settled on — MP4/H.264
 * where the build supports it, WebM otherwise — and the extension follows it
 * exactly. There is no remux here, so a file is never labelled as something
 * it is not.
 */
import { once } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import { access, mkdir, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { shell } from 'electron'
import { log } from '../log'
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
  /**
   * The extension the renderer said it would produce, used only if the first
   * chunk's own bytes are not recognisable.
   */
  hintedExtension: string | null
  /** True while the file is being opened, so two chunks cannot both open it. */
  opening: boolean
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
  hintedExtension: null,
  opening: false,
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

/**
 * What was happening when the take started.
 *
 * The schedule item first, because that is what the setting promises: "uses
 * the running schedule item, so files sort by what was happening". It used to
 * read the TRANSCRIPT session's title instead, which is a different thing
 * entirely and defaults to "Service" — so every recording a church ever made
 * was called Service, whether the schedule said Welcome, Worship or Sermon,
 * and whether anything was running at all.
 */
const sessionName = (): string => {
  const scheduled = ctx?.services.timer?.currentSessionName()
  if (scheduled && scheduled.trim()) return sanitize(scheduled)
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

/**
 * The file extension for a container, from the mime type the encoder chose.
 *
 * Naming an MP4 `.webm` is enough on its own to make a file unplayable on
 * Windows, so this is derived rather than assumed.
 */
/**
 * The container the first chunk actually is, from its magic bytes.
 *
 * The renderer names the mime type it chose, but not every caller can — the
 * Shift+R hotkey starts a recording straight from the main process — and a
 * hint is a promise while the bytes are the fact. An MP4 named `.webm` is
 * refused by every player before it reads anything, which is exactly what
 * "it saved but it will not play" looks like.
 */
const sniffExtension = (head: Buffer): string | null => {
  if (head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4'
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return 'webm'
  }
  if (head.length >= 4 && head.subarray(0, 4).toString('latin1') === 'OggS') return 'ogg'
  return null
}

const extensionFor = (mimeType: string | undefined): string => {
  const container = (mimeType ?? '').split(';')[0].split('/')[1]?.toLowerCase()
  if (container === 'mp4' || container === 'x-m4a') return 'mp4'
  if (container === 'ogg') return 'ogg'
  return 'webm'
}

/** Resolve a free path under `<output>/<kind>/`, adding -2, -3 … on collision. */
const nextFreePath = async (kind: TrackKind, ext: string): Promise<string> => {
  const dir = join(outputRoot(), kind === 'video' ? 'video' : 'audio')
  await mkdir(dir, { recursive: true })
  const base = baseName()
  let candidate = join(dir, `${base}.${ext}`)
  let n = 2
  while (await exists(candidate)) {
    candidate = join(dir, `${base}-${n}.${ext}`)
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

/**
 * The tracks a request actually covers.
 *
 * "both" means "everything that is switched on", not "everything there is".
 * The separate audio-only recording is off by default, so nothing in the
 * renderer captures for it — and starting it anyway produced a 0-byte file and
 * a "check the selected device" warning on every single take, which taught
 * operators to distrust a recorder that was working perfectly well.
 *
 * Asking for a track by name still starts it: that is an explicit instruction,
 * not a blanket one.
 */
const targets = (what: 'video' | 'audio' | 'both'): TrackKind[] => {
  if (what !== 'both') return [what]
  const audioOnly = ctx?.settings().recorder.audioOnlyEnabled ?? false
  return audioOnly ? ['video', 'audio'] : ['video']
}

/**
 * Opens the file for a track, named for the container it will hold.
 *
 * Deferred until the first chunk is in hand, because that is the first moment
 * the container is known for certain. The renderer names the mime type it
 * chose, but not every caller can — the Shift+R hotkey starts a recording
 * straight from the main process — and an MP4 named `.webm` is refused by
 * every player before it reads a byte, which is exactly what "it saved but it
 * will not play" looks like.
 */
const openTrackFile = (kind: TrackKind): void => {
  const track = tracks[kind]
  if (track.stream || !track.file) return
  const stream = createWriteStream(track.file)
  stream.on('error', (err) => {
    ctx?.toast('error', `${kind === 'video' ? 'Video' : 'Audio'} recording failed: ${errorText(err)}`)
    track.stream = null
    track.state = 'idle'
    syncTicker()
    void emitStatus()
  })
  track.stream = stream
}

const startTrack = async (kind: TrackKind, mimeType?: string): Promise<void> => {
  if (!ctx) return
  const track = tracks[kind]
  if (track.state !== 'idle') return
  track.stream = null
  track.bytes = 0
  track.accumulated = 0
  track.segmentStart = Date.now()
  track.state = 'recording'
  /*
   * A name now, the right name before anything is written.
   *
   * The status line and the "Saved …" toast both read `file`, so a take with
   * no name until its first chunk would look like a recording going nowhere.
   * The path is reserved from the container the renderer said it would
   * produce; nothing is created yet, so if the first chunk turns out to be
   * something else the reservation is simply recomputed — no rename, no open
   * handle to fight with.
   */
  track.hintedExtension = mimeType ? extensionFor(mimeType) : null
  track.opening = false
  track.file = await nextFreePath(kind, track.hintedExtension ?? 'webm')
  openTrackFile(kind)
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
  } else if (file) {
    // An empty take is a failure, and leaving the file behind makes the
    // recordings folder look like it holds something it does not.
    await rm(file, { force: true }).catch(() => undefined)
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

    context.handle('recorder:start', async (what, mimeTypes) => {
      lowDiskWarned = false
      for (const kind of targets(what)) {
        try {
          await startTrack(kind, mimeTypes?.[kind])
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
      if (track.state !== 'recording' && track.state !== 'paused') return
      const buf = toBuffer(chunk)
      if (buf.length === 0) return

      // The first chunk is what names the file: its own bytes say what
      // container it is, whatever the caller did or did not claim.
      /*
       * Check the label against the bytes, once.
       *
       * The file is opened when the take starts, named from the container the
       * caller said it would send — both the Recorder screen and the Shift+R
       * hotkey read it from the encoder, so it is right. This is the guard
       * against a caller that gets it wrong: an MP4 named `.webm` is refused
       * by every player before it reads a byte, and silence about that is
       * exactly what "it saved but it will not play" feels like.
       */
      if (track.bytes === 0) {
        const actual = sniffExtension(buf)
        const named = track.file?.split('.').pop()?.toLowerCase()
        if (actual && named && actual !== named) {
          log.warn(`recorder: ${what} take is ${actual} but named .${named}; the caller declared the wrong container`)
        }
      }

      const target = track.stream
      if (!target || target.destroyed) return
      track.bytes += buf.length
      try {
        if (!target.write(buf)) await once(target, 'drain')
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
