/**
 * The recording made on this computer.
 *
 * It is made in the stream window, beside the stream and from the same
 * picture and sound (renderer/src/live): the program with everything on it.
 * The window sends the encoded file through `recorder:writeChunk` a piece at
 * a time; this owns the files, the clock and the disk space. With an ATEM
 * recording to its own disk, a start and a stop are passed on to it, and its
 * clock is shown here.
 *
 * The container is whatever the window's encoder makes — MP4/H.264 where the
 * build supports it, WebM otherwise — and the extension follows it exactly.
 * There is no remux here, so a file is never labelled as something it is not.
 *
 * Takes are numbered: a piece that arrives late belongs to its own take, not
 * to the one after it.
 */
import { tr } from '../../shared/i18n'
import { once } from 'node:events'
import { createWriteStream, type WriteStream } from 'node:fs'
import { access, mkdir, rm, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { shell } from 'electron'
import { addLeaveCheck } from '../closeGuard'
import { log } from '../log'
import { explorerPath } from '../paths'
import type { ServiceContext, ServiceModule } from '../context'
import type { RecorderStatus } from '../../shared/types'
import { recordingBaseName, sanitizeRecordingName } from '../../shared/recording-name'

declare module '../context' {
  interface Services {
    recorder?: {
      start: () => Promise<RecorderStatus>
      stop: () => Promise<RecorderStatus>
      /** The stream window has crashed or hangs, and is being opened again. */
      windowLost: () => void
      /** Told when an ATEM's own recording changes. */
      refresh: () => void
    }
  }
}

type Part = 'video' | 'audio'

interface TakeFile {
  path: string
  stream: WriteStream | null
  bytes: number
}

interface Take {
  id: number
  state: 'starting' | 'recording' | 'paused' | 'stopping'
  files: Partial<Record<Part, TakeFile>>
  /** Seconds banked from finished run segments. */
  accumulated: number
  /** Wall-clock ms the current run segment started; 0 while it is not running. */
  since: number
}

const DISK_TTL_MS = 5000
const LOW_DISK_BYTES = 2 * 1024 * 1024 * 1024

let ctx: ServiceContext | null = null
let statusTimer: ReturnType<typeof setInterval> | null = null
let lowDiskWarned = false
let leaveCheckAdded = false
let take: Take | null = null
let takes = 0
/** A start or a stop under way: the next waits for it. */
let turn: Promise<unknown> = Promise.resolve()

let disk = { free: 0, total: 0, at: 0, dir: '' }

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/* ------------------------------------------------------------------ disk */

const outputRoot = (): string => {
  const folder = ctx?.settings().recorder.outputFolder.trim()
  return folder && folder.length > 0 ? folder : (ctx?.paths.recordings ?? '.')
}

/**
 * Free and total space on the disk the recordings go to.
 *
 * Read for the folder as it is now, so choosing another folder shows its disk
 * at once rather than the old one's for the next few seconds. A folder that is
 * not made yet is measured by the nearest folder above it that is: the disk it
 * will be made on.
 */
const readDisk = async (): Promise<{ free: number; total: number }> => {
  const now = Date.now()
  const dir = outputRoot()
  if (dir === disk.dir && now - disk.at < DISK_TTL_MS) return { free: disk.free, total: disk.total }
  disk = { free: 0, total: 0, at: now, dir }
  let probe = dir
  for (;;) {
    try {
      const stats = await statfs(probe)
      disk = { free: Number(stats.bavail) * Number(stats.bsize), total: Number(stats.blocks) * Number(stats.bsize), at: now, dir }
      break
    } catch {
      // Not there yet, or statfs is unavailable on this file system: try the
      // folder above; at the top, report unknown rather than failing the call.
      const above = dirname(probe)
      if (above === probe) break
      probe = above
    }
  }
  return { free: disk.free, total: disk.total }
}

/* --------------------------------------------------------------- naming */

/**
 * What was happening when the take started: the session under way, so files
 * sort by what was happening, then the transcript's title.
 */
const sessionName = (): string => {
  const scheduled = ctx?.services.timer?.currentSessionName()
  if (scheduled && scheduled.trim()) return sanitizeRecordingName(scheduled)
  const title = ctx?.services.transcription?.currentSession()?.title
  return sanitizeRecordingName(title && title.trim().length > 0 ? title : 'Service')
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
 * The container the first piece actually is, from its magic bytes.
 *
 * The window names the type it asked its encoder for, but that is a promise
 * while the bytes are the fact: a Chromium on Linux says it records MP4 audio
 * and hands over WebM. An MP4 named `.webm` is refused by every player before
 * it reads anything, which is exactly what "it saved but it will not play"
 * looks like.
 */
const sniffExtension = (head: Buffer): string | null => {
  if (head.length >= 12 && head.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4'
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm'
  if (head.length >= 4 && head.subarray(0, 4).toString('latin1') === 'OggS') return 'ogg'
  return null
}

const extensionFor = (mimeType: string): string => {
  const container = mimeType.split(';')[0].split('/')[1]?.toLowerCase()
  if (container === 'mp4' || container === 'x-m4a') return 'mp4'
  if (container === 'ogg') return 'ogg'
  return 'webm'
}

/** Resolve a free path under `<output>/<part>/`, adding -2, -3 … on collision. */
const nextFreePath = async (part: Part, ext: string): Promise<string> => {
  const dir = join(outputRoot(), part)
  await mkdir(dir, { recursive: true })
  const base = recordingBaseName(sessionName())
  let candidate = join(dir, `${base}.${ext}`)
  let n = 2
  while (await exists(candidate)) {
    candidate = join(dir, `${base}-${n}.${ext}`)
    n += 1
  }
  return candidate
}

/* --------------------------------------------------------------- status */

/** Whether an ATEM records to its own disk: the switcher in use, and chosen to. */
const onAtem = (): boolean => {
  const s = ctx?.settings()
  return s?.stream.switcher === 'atem' && s.recorder.where === 'atem'
}

const elapsedOf = (t: Take): number => Math.max(0, Math.floor(t.accumulated + (t.since ? (Date.now() - t.since) / 1000 : 0)))

const status = async (): Promise<RecorderStatus> => {
  const { free, total } = await readDisk()
  const idle = { state: 'idle' as const, elapsed: 0, file: null }
  if (onAtem()) {
    const r = ctx?.services.stream?.state().switcher.recording
    return { video: r && r.state !== 'idle' ? { state: 'recording', elapsed: r.seconds, file: null } : idle, audio: idle, diskFree: free, diskTotal: total }
  }
  const of = (part: Part): RecorderStatus['video'] => {
    const file = take?.files[part]
    return take && file && take.state !== 'starting' ? { state: take.state === 'paused' ? 'paused' : 'recording', elapsed: elapsedOf(take), file: file.path } : idle
  }
  return { video: of('video'), audio: of('audio'), diskFree: free, diskTotal: total }
}

const emitStatus = async (): Promise<RecorderStatus> => {
  const now = await status()
  ctx?.emit({ type: 'recorder:status', status: now })
  if (!lowDiskWarned && take && now.diskFree > 0 && now.diskFree < LOW_DISK_BYTES) {
    lowDiskWarned = true
    ctx?.toast('warn', tr('Less than 2 GB of disk space left. The recording may stop early.'))
  }
  return now
}

const syncTicker = (): void => {
  if (take && !statusTimer) statusTimer = setInterval(() => void emitStatus(), 1000)
  else if (!take && statusTimer) {
    clearInterval(statusTimer)
    statusTimer = null
  }
}

/* --------------------------------------------------------------- a take */

const openFile = (t: Take, part: Part, path: string): void => {
  const file: TakeFile = { path, stream: createWriteStream(path), bytes: 0 }
  file.stream!.on('error', (err) => {
    file.stream = null
    if (take !== t) return
    ctx?.toast('error', tr('The recording stopped: {reason}', { reason: errorText(err) }))
    void stop()
  })
  t.files[part] = file
}

const closeFile = async (file: TakeFile): Promise<void> => {
  const stream = file.stream
  file.stream = null
  if (!stream) return
  await new Promise<void>((resolve) => {
    const guard = setTimeout(resolve, 5000)
    guard.unref()
    const finish = (): void => {
      clearTimeout(guard)
      resolve()
    }
    stream.once('error', finish)
    stream.once('close', finish)
    stream.end(finish)
  })
}

/** Closes a take's files, and says where they are, or that one came to nothing. */
const finish = async (t: Take): Promise<void> => {
  t.state = 'stopping'
  if (t.since) t.accumulated += (Date.now() - t.since) / 1000
  t.since = 0
  for (const part of ['video', 'audio'] as const) {
    const file = t.files[part]
    if (!file) continue
    await closeFile(file)
    if (file.bytes > 0) ctx?.toast('success', part === 'video' ? tr('Saved video recording: {file}', { file: file.path }) : tr('Saved audio recording: {file}', { file: file.path }))
    else {
      // An empty file left behind makes the recordings folder look like it holds something it does not.
      await rm(file.path, { force: true }).catch(() => undefined)
      ctx?.toast('warn', part === 'video' ? tr('The video recording is empty.') : tr('The audio recording is empty.'))
    }
  }
}

/** One after another: a stop pressed while a start is under way ends what it started. */
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const next = turn.then(run, run)
  turn = next.catch(() => undefined)
  return next
}

const start = (): Promise<RecorderStatus> =>
  inTurn(async () => {
    const stream = ctx?.services.stream
    if (!ctx || !stream) throw new Error(tr('The recorder is not running yet.'))
    if (onAtem()) {
      await stream.command({ kind: 'recording', on: true })
      return emitStatus()
    }
    if (take) return emitStatus()
    lowDiskWarned = false
    const t: Take = { id: ++takes, state: 'starting', files: {}, accumulated: 0, since: 0 }
    take = t
    try {
      const kinds = await stream.capture.prepare(t.id, { videoKbps: Math.round(ctx.settings().recorder.videoBitrate / 1000), audioOnly: ctx.settings().recorder.audioOnlyEnabled })
      openFile(t, 'video', await nextFreePath('video', extensionFor(kinds.video)))
      if (kinds.audio) openFile(t, 'audio', await nextFreePath('audio', extensionFor(kinds.audio)))
      await stream.capture.start(t.id)
      t.state = 'recording'
      t.since = Date.now()
    } catch (err) {
      take = null
      stream.capture.release()
      for (const file of Object.values(t.files)) {
        await closeFile(file)
        await rm(file.path, { force: true }).catch(() => undefined)
      }
      await emitStatus()
      throw new Error(tr('Could not start the recording: {reason}', { reason: errorText(err) }))
    }
    syncTicker()
    return emitStatus()
  })

const stop = (): Promise<RecorderStatus> =>
  inTurn(async () => {
    const stream = ctx?.services.stream
    if (onAtem() && !take) {
      await stream?.command({ kind: 'recording', on: false })
      return emitStatus()
    }
    const t = take
    if (!t) return emitStatus()
    // Its last piece is written before the window says it has stopped.
    await stream?.capture.stop(t.id).catch((err: unknown) => log.warn(`recorder: the take did not stop cleanly: ${errorText(err)}`))
    await finish(t)
    take = null
    stream?.capture.release()
    syncTicker()
    return emitStatus()
  })

const pause = (): Promise<RecorderStatus> =>
  inTurn(async () => {
    const t = take
    if (!t || (t.state !== 'recording' && t.state !== 'paused')) return emitStatus()
    const pausing = t.state === 'recording'
    await ctx?.services.stream?.capture.pause(t.id, pausing)
    if (pausing) t.accumulated += (Date.now() - t.since) / 1000
    t.since = pausing ? 0 : Date.now()
    t.state = pausing ? 'paused' : 'recording'
    return emitStatus()
  })

/**
 * The stream window crashed, or was closed because it hung. What it had sent
 * is kept as a finished file, which another page cannot carry on, and the
 * recording goes on in a new one as soon as the window is back, paused if it
 * was. A start or a stop under way is told by the window's own calls.
 */
const windowLost = (): void => {
  const t = take
  if (!t || t.state === 'starting' || t.state === 'stopping') return
  const paused = t.state === 'paused'
  void inTurn(async () => {
    if (take !== t) return false
    await finish(t)
    take = null
    syncTicker()
    return true
  })
    .then(async (ended) => {
      if (!ended) return
      await start()
      if (paused) await pause()
      ctx?.toast('warn', tr('The recording was interrupted. It continues in a new file.'))
    })
    .catch((err: unknown) => ctx?.toast('error', errorText(err)))
}

/** Copy the incoming piece; `Buffer.from(ArrayBuffer)` would alias renderer memory. */
const toBuffer = (chunk: unknown): Buffer | null =>
  ArrayBuffer.isView(chunk)
    ? Buffer.from(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength))
    : chunk instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(chunk))
      : null

const writeChunk = async (id: number, part: Part, chunk: unknown): Promise<void> => {
  const t = take
  const file = part === 'video' || part === 'audio' ? t?.files[part] : undefined
  const buf = toBuffer(chunk)
  if (!t || t.id !== id || !file || !buf || buf.length === 0) return
  if (file.bytes === 0) {
    /*
     * The label checked against the bytes, once, while nothing is written
     * yet: a .mp4 holding WebM is refused by players that trust the name.
     */
    const actual = sniffExtension(buf)
    const named = file.path.split('.').pop()?.toLowerCase()
    if (actual && actual !== named) {
      log.warn(`recorder: the ${part} take is ${actual} but was named .${named}; renamed before writing`)
      const empty = file.path
      await closeFile(file)
      await rm(empty, { force: true }).catch(() => undefined)
      file.path = await nextFreePath(part, actual)
      file.stream = createWriteStream(file.path)
      file.stream.on('error', (err) => ctx?.toast('error', tr('The recording stopped: {reason}', { reason: errorText(err) })))
      void emitStatus()
    }
  }
  const target = file.stream
  if (!target || target.destroyed) return
  file.bytes += buf.length
  if (!target.write(buf)) await once(target, 'drain')
}

const mod: ServiceModule = {
  name: 'recorder',

  register(context: ServiceContext): void {
    ctx = context
    take = null
    if (!leaveCheckAdded) {
      leaveCheckAdded = true
      addLeaveCheck(() => (take ? 'the recording' : null))
    }
    context.services.recorder = { start, stop, windowLost, refresh: () => void emitStatus() }

    context.handle('recorder:start', start)
    context.handle('recorder:stop', stop)
    context.handle('recorder:pause', pause)
    context.handle('recorder:writeChunk', writeChunk)
    context.handle('recorder:status', status)
    context.handle('recorder:openFolder', async () => {
      const dir = outputRoot()
      try {
        await mkdir(dir, { recursive: true })
        const err = await shell.openPath(explorerPath(dir))
        if (err) context.toast('error', tr('Could not open the recordings folder: {reason}', { reason: err }))
      } catch (err) {
        context.toast('error', tr('Could not open the recordings folder: {reason}', { reason: errorText(err) }))
      }
    })
  },

  async dispose(): Promise<void> {
    const t = take
    take = null
    syncTicker()
    if (t) for (const file of Object.values(t.files)) await closeFile(file)
    ctx = null
  }
}

export default mod
