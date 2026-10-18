/**
 * Camera / microphone capture for the Recorder screen.
 *
 * Owns getUserMedia, the AnalyserNode behind the meters and the MediaRecorder
 * that streams encoded chunks to the main process:
 *
 *   recorder:start(what) -> MediaRecorder(stream) -> ondataavailable
 *     -> blob.arrayBuffer() -> recorder:writeChunk(what, buf)
 *     -> on stop: recorder:stop(what)
 *
 * Capture state lives in a module-level registry rather than component state so
 * that leaving the screen mid-take does not kill the recording — and so that a
 * recording started from the global Shift+R hotkey (which only talks to the
 * main process) still gets a real encoder attached here. Everything is released
 * the moment nothing is recording: a camera light left on is a real bug.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type CaptureKind = 'video' | 'audio'
export type CaptureStatus = 'off' | 'starting' | 'live' | 'error'
export type CaptureErrorCode = 'denied' | 'notfound' | 'busy' | 'unsupported' | 'unknown'

export interface CaptureError {
  code: CaptureErrorCode
  /** Short headline, matching the design's permission panel. */
  title: string
  /** One-line explanation shown under the headline. */
  detail: string
  /** Raw platform message, kept for the "why is this happening" surface. */
  raw: string
}

export type TransportState = 'idle' | 'recording' | 'paused'

export type CaptureNotice = (level: 'info' | 'success' | 'warn' | 'error', message: string) => void

export interface UseMediaCaptureOptions {
  kind: CaptureKind
  /** Open the device. False releases it (unless a recording is running). */
  active: boolean
  videoDeviceId?: string
  audioDeviceId?: string
  videoBitrate?: number
  /** Transport state reported by the main process, so remote starts attach here. */
  desired?: TransportState
  onNotice?: CaptureNotice
}

export interface MediaCapture {
  status: CaptureStatus
  error: CaptureError | null
  stream: MediaStream | null
  recording: boolean
  paused: boolean
  /** True when a camera opened but its microphone could not be added. */
  audioMissing: boolean
  /** True when the open stream carries an audio track to measure. */
  hasAudio: boolean
  /** "WEBM · VP9 · 6.0 Mbps" — the real container the encoder chose. */
  formatLabel: string
  start: () => Promise<void>
  stop: () => Promise<void>
  togglePause: () => Promise<void>
  retry: () => Promise<void>
  /** Instantaneous input level, 0..1. Poll from a rAF loop. */
  getLevel: () => number
  /** `count` peak-amplitude buckets, 0..1, for the waveform. */
  getBars: (count: number) => number[]
}

/* ------------------------------------------------------- registry */

/**
 * Byte view the analyser writes into. The ArrayBuffer is allocated explicitly:
 * `getByteTimeDomainData` will not accept a view over a SharedArrayBuffer, and
 * the bare `new Uint8Array(n)` overload widens to `ArrayBufferLike`.
 */
type ByteBuffer = Uint8Array<ArrayBuffer>
const makeBuffer = (size: number): ByteBuffer => new Uint8Array(new ArrayBuffer(size))

interface Entry {
  status: CaptureStatus
  error: CaptureError | null
  stream: MediaStream | null
  ctx: AudioContext | null
  source: MediaStreamAudioSourceNode | null
  analyser: AnalyserNode | null
  buffer: ByteBuffer | null
  recorder: MediaRecorder | null
  paused: boolean
  audioMissing: boolean
  mimeType: string
  /** Device signature the current stream was opened with. */
  key: string
  /** Guards async opens against a newer one. */
  gen: number
  /** Serialises chunk writes so `recorder:stop` lands after the last chunk. */
  chain: Promise<void>
  /** Set when the main process already stopped the take. */
  skipStop: boolean
  notify: CaptureNotice | null
}

const blank = (): Entry => ({
  status: 'off',
  error: null,
  stream: null,
  ctx: null,
  source: null,
  analyser: null,
  buffer: null,
  recorder: null,
  paused: false,
  audioMissing: false,
  mimeType: '',
  key: '',
  gen: 0,
  chain: Promise.resolve(),
  skipStop: false,
  notify: null
})

const entries: Record<CaptureKind, Entry> = { video: blank(), audio: blank() }
const listeners: Record<CaptureKind, Set<() => void>> = { video: new Set(), audio: new Set() }

const emit = (kind: CaptureKind): void => {
  listeners[kind].forEach((fn) => fn())
}

const notify = (kind: CaptureKind, level: 'info' | 'success' | 'warn' | 'error', message: string): void => {
  entries[kind].notify?.(level, message)
}

/* --------------------------------------------------------- errors */

const describeError = (err: unknown, kind: CaptureKind): CaptureError => {
  const device = kind === 'video' ? 'Camera' : 'Microphone'
  const name = err instanceof DOMException ? err.name : ''
  const raw = err instanceof Error ? err.message : String(err)
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return {
      code: 'denied',
      title: `${device} permission denied`,
      detail: 'Allow access in system settings, then retry.',
      raw
    }
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError')
    return {
      code: 'notfound',
      title: `No ${device.toLowerCase()} found`,
      detail: 'Connect one or choose another device, then retry.',
      raw
    }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError')
    return {
      code: 'busy',
      title: `${device} is in use`,
      detail: 'Close the app using it, then retry.',
      raw
    }
  if (name === 'TypeError' || name === 'NotSupportedError')
    return {
      code: 'unsupported',
      title: 'Capture is not available',
      detail: 'Check Settings → Permissions.',
      raw
    }
  return {
    code: 'unknown',
    title: `${device} could not start`,
    detail: raw || 'The device reported an unknown error.',
    raw
  }
}

/* ---------------------------------------------------- device open */

const releaseAnalyser = (e: Entry): void => {
  try {
    e.source?.disconnect()
    e.analyser?.disconnect()
    void e.ctx?.close()
  } catch {
    /* an already-closed context throws; nothing to do. */
  }
  e.source = null
  e.analyser = null
  e.buffer = null
  e.ctx = null
}

const attachAnalyser = (e: Entry, stream: MediaStream): void => {
  releaseAnalyser(e)
  const track = stream.getAudioTracks()[0]
  if (!track) return
  try {
    const ctx = new AudioContext()
    const source = ctx.createMediaStreamSource(new MediaStream([track]))
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.75
    // Deliberately not connected to ctx.destination: that would feed back.
    source.connect(analyser)
    e.ctx = ctx
    e.source = source
    e.analyser = analyser
    e.buffer = makeBuffer(analyser.fftSize)
  } catch {
    releaseAnalyser(e)
  }
}

/** Stops every track and tears the analyser down. Never touches a live take. */
const releaseCapture = (kind: CaptureKind): void => {
  const e = entries[kind]
  if (e.recorder) return
  e.gen += 1
  e.stream?.getTracks().forEach((t) => t.stop())
  releaseAnalyser(e)
  e.stream = null
  e.key = ''
  e.status = 'off'
  e.error = null
  e.audioMissing = false
  emit(kind)
}

interface OpenParams {
  key: string
  videoDeviceId?: string
  audioDeviceId?: string
}

const constraint = (id: string | undefined, exact: boolean): MediaTrackConstraints | boolean =>
  !id || id === 'default' ? true : exact ? { deviceId: { exact: id } } : { deviceId: id }

/** The device a track really came from; empty when the browser does not say. */
const deviceOf = (track: MediaStreamTrack | undefined): string => {
  try {
    return track?.getSettings().deviceId ?? ''
  } catch {
    return ''
  }
}

/** What was last said about a substitute, so opening the screen again does not repeat it. */
const toldAbout: Record<CaptureKind, string> = { video: '', audio: '' }

/*
 * The attempts above relax step by step, down to "any camera". An operator who
 * chose the camera on the lectern and unplugged it would record the sermon from
 * whatever else is attached, with the screen saying READY. Say so.
 */
const warnOfSubstitute = (kind: CaptureKind, stream: MediaStream, params: OpenParams): void => {
  const missing: string[] = []
  const named = (id: string | undefined): id is string => !!id && id !== 'default'
  if (kind === 'video' && named(params.videoDeviceId)) {
    const got = deviceOf(stream.getVideoTracks()[0])
    if (got && got !== params.videoDeviceId) missing.push('camera')
  }
  if (named(params.audioDeviceId)) {
    const got = deviceOf(stream.getAudioTracks()[0])
    if (got && got !== params.audioDeviceId) missing.push('microphone')
  }
  const said = missing.join()
  if (!said) {
    toldAbout[kind] = ''
    return
  }
  if (toldAbout[kind] === said) return
  toldAbout[kind] = said
  notify(
    kind,
    'warn',
    missing.length === 1
      ? `${missing[0] === 'camera' ? 'Camera' : 'Microphone'} not found. Using the default ${missing[0]}.`
      : 'Camera and microphone not found. Using the defaults.'
  )
}

const openCapture = async (kind: CaptureKind, params: OpenParams): Promise<void> => {
  ensureFormatProbe()
  const e = entries[kind]
  if (e.recorder) return
  releaseCapture(kind)
  const gen = ++e.gen
  e.status = 'starting'
  e.error = null
  e.audioMissing = false
  emit(kind)

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    e.status = 'error'
    e.error = describeError(new DOMException('mediaDevices unavailable', 'NotSupportedError'), kind)
    emit(kind)
    return
  }

  const audio = constraint(params.audioDeviceId, true)
  const video = kind === 'video' ? constraint(params.videoDeviceId, true) : false

  /*
   * Each step gives up one thing: first the exact camera, then the exact
   * microphone, then both choices, then the sound. A camera that is missing
   * must not cost the chosen microphone, nor the other way round.
   */
  const steps: MediaStreamConstraints[] =
    kind === 'video'
      ? [
          { video, audio },
          { video: constraint(params.videoDeviceId, false), audio },
          { video: constraint(params.videoDeviceId, false), audio: constraint(params.audioDeviceId, false) },
          { video: true, audio: true },
          { video: true, audio: false }
        ]
      : [{ audio }, { audio: constraint(params.audioDeviceId, false) }, { audio: true }]
  // With the default devices most steps are the same request; ask once.
  const attempts = steps.filter((step, i) => i === 0 || JSON.stringify(step) !== JSON.stringify(steps[i - 1]))

  let stream: MediaStream | null = null
  let lastError: unknown = null
  for (let i = 0; i < attempts.length; i += 1) {
    try {
      stream = await navigator.mediaDevices.getUserMedia(attempts[i])
      if (i > 0 && kind === 'video' && attempts[i].audio === false) e.audioMissing = true
      break
    } catch (err) {
      lastError = err
      // A denied permission will not be fixed by relaxing constraints.
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) break
    }
  }

  if (gen !== e.gen) {
    stream?.getTracks().forEach((t) => t.stop())
    return
  }

  if (!stream) {
    e.status = 'error'
    e.error = describeError(lastError, kind)
    e.stream = null
    emit(kind)
    return
  }

  e.stream = stream
  e.key = params.key
  e.status = 'live'
  e.error = null
  warnOfSubstitute(kind, stream, params)
  attachAnalyser(e, stream)
  // A device unplugged mid-service should surface as an error, not a frozen frame.
  stream.getTracks().forEach((t) => {
    t.onended = (): void => {
      if (entries[kind].stream !== stream) return
      entries[kind].status = 'error'
      entries[kind].error = describeError(new DOMException('Device disconnected', 'NotFoundError'), kind)
      emit(kind)
    }
  })
  emit(kind)
}

/* ------------------------------------------------------ recording */

const MIMES: Record<CaptureKind, string[]> = {
  /*
   * MP4/H.264 first, because a recording nobody can play is not a recording.
   *
   * This used to record VP9 in WebM, which Chromium plays and Windows does
   * not: an operator double-clicked their sermon and got an error, on the one
   * file they most needed to hand to someone. H.264 in MP4 plays on Windows,
   * macOS, phones and in every editor without installing anything. WebM stays
   * as the fallback for builds whose encoder cannot do MP4.
   */
  video: [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ],
  audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']
}

/**
 * The format the encoder will actually produce, tested rather than asked.
 *
 * `MediaRecorder.isTypeSupported` answers true for H.264 in MP4 on machines
 * where recording it yields no data at all — the encoder accepts the config,
 * starts, and never fires `ondataavailable`. Believing it would mean a whole
 * sermon recorded to a zero-byte file with nothing on screen to say so, which
 * is far worse than the WebM playback problem MP4 is here to solve.
 *
 * So each candidate is run for a fraction of a second against a throwaway
 * stream, and the first one that hands back real bytes is the one used. The
 * result is cached: this happens once per launch, before the first take.
 */
const proven: Partial<Record<CaptureKind, string>> = {}

const probeStream = (kind: CaptureKind): { stream: MediaStream; close: () => void } => {
  if (kind === 'audio') {
    const ctx = new AudioContext()
    const dest = ctx.createMediaStreamDestination()
    const osc = ctx.createOscillator()
    osc.connect(dest)
    osc.start()
    return {
      stream: dest.stream,
      close: () => {
        try {
          osc.stop()
        } catch {
          /* already stopped */
        }
        void ctx.close()
      }
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const paint = canvas.getContext('2d')
  // A still canvas can encode to nothing at all, so give it something to do.
  const timer = window.setInterval(() => {
    if (!paint) return
    paint.fillStyle = paint.fillStyle === '#000000' ? '#ffffff' : '#000000'
    paint.fillRect(0, 0, canvas.width, canvas.height)
  }, 40)
  const stream = canvas.captureStream(25)
  return {
    stream,
    close: () => {
      window.clearInterval(timer)
      stream.getTracks().forEach((t) => t.stop())
    }
  }
}

const producesData = (kind: CaptureKind, mimeType: string): Promise<boolean> =>
  new Promise((resolve) => {
    let probe: { stream: MediaStream; close: () => void } | null = null
    let recorder: MediaRecorder | null = null
    let settled = false
    const done = (ok: boolean): void => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      try {
        recorder?.stop()
      } catch {
        /* already stopped */
      }
      probe?.close()
      resolve(ok)
    }
    const timer = window.setTimeout(() => done(false), 1200)
    try {
      probe = probeStream(kind)
      recorder = new MediaRecorder(probe.stream, { mimeType })
      recorder.ondataavailable = (ev) => done(ev.data && ev.data.size > 0)
      recorder.onerror = () => done(false)
      recorder.start(150)
    } catch {
      done(false)
    }
  })

/**
 * The format to record in, right now.
 *
 * Returns the proven one once the probe has finished, and until then the
 * safest thing that works everywhere. Pressing record has to start recording
 * immediately — waiting a second or two for a probe is not a trade a live
 * tool can make — so the preferred format is an upgrade the probe grants, not
 * a promise made before it is checked.
 */
export const pickMimeType = (kind: CaptureKind): string => {
  if (typeof MediaRecorder === 'undefined') return ''
  const settled = proven[kind]
  if (settled !== undefined) return settled
  return MIMES[kind].find((m) => SAFE.test(m) && MediaRecorder.isTypeSupported(m)) ?? ''
}

/**
 * Formats that have never been seen to accept a config and then produce
 * nothing. WebM is what Chromium has always encoded natively.
 */
const SAFE = /webm/i

/** The proven format, probing the candidates in order the first time. */
export const provenMimeType = async (kind: CaptureKind): Promise<string> => {
  if (typeof MediaRecorder === 'undefined') return ''
  const cached = proven[kind]
  if (cached !== undefined) return cached
  for (const candidate of MIMES[kind]) {
    if (!MediaRecorder.isTypeSupported(candidate)) continue
    if (await producesData(kind, candidate)) {
      proven[kind] = candidate
      return candidate
    }
  }
  // Nothing proved itself; let the browser choose and let the main process
  // name the file from the bytes it receives.
  proven[kind] = ''
  return ''
}

/** "WEBM · VP9 · 6.0 Mbps" — what the encoder is actually producing. */
export const formatLabel = (kind: CaptureKind, mimeType: string, bitrate?: number): string => {
  const mime = mimeType || (kind === 'video' ? 'video/webm' : 'audio/webm')
  const container = (mime.split(';')[0].split('/')[1] ?? 'webm').toUpperCase()
  const codecs = /codecs=([^;]+)/.exec(mime)?.[1] ?? ''
  const primary = (codecs.split(',')[0] || (kind === 'video' ? 'vp8' : 'opus')).toUpperCase()
  const tail = kind === 'video' ? `${((bitrate ?? 6_000_000) / 1_000_000).toFixed(1)} Mbps` : '48 kHz'
  return `${container} · ${primary} · ${tail}`
}

const runChain = (kind: CaptureKind, job: () => Promise<void>, quiet = false): void => {
  const e = entries[kind]
  e.chain = e.chain
    .then(job)
    .catch((err: unknown) => {
      if (quiet) return
      notify(kind, 'error', `The recording could not be written. ${err instanceof Error ? err.message : String(err)}`)
    })
}

/*
 * Probe once, when a camera or microphone is first opened — the Recorder
 * screen, the audio-only recording, or a take started from anywhere.
 *
 * It used to run at launch, and its test tone started the browser's audio
 * process (about 100 MB) and a video encoder on every computer, including the
 * ones that only ever present. Nothing waits for it: until it answers, a take
 * records in WebM, which works everywhere, and the main process names the file
 * from the bytes it receives (recorder.ts sniffExtension). Opening the camera
 * takes longer than the probe, so a take started cold still usually gets the
 * proven format.
 */
let probing = false
const ensureFormatProbe = (): void => {
  if (probing || typeof MediaRecorder === 'undefined' || typeof document === 'undefined') return
  probing = true
  for (const kind of ['video', 'audio'] as const) {
    // The label on the Recorder screen names the format; repaint it once it is known.
    void provenMimeType(kind).then(() => emit(kind))
  }
}

const startRecording = async (
  kind: CaptureKind,
  opts: { viaIpc: boolean; videoBitrate?: number }
): Promise<void> => {
  const e = entries[kind]
  if (e.recorder) return
  if (!e.stream || e.status !== 'live') {
    notify(kind, 'error', `The ${kind === 'video' ? 'camera' : 'microphone'} is not running yet.`)
    return
  }
  if (typeof MediaRecorder === 'undefined') {
    notify(kind, 'error', 'Recording is not available on this computer.')
    return
  }

  /*
   * The container is decided here and named to the main process, because the
   * file's extension has to match what the encoder actually produces. An MP4
   * written as .webm is refused by every player before it reads a byte.
   */
  const mimeType = pickMimeType(kind)

  if (opts.viaIpc) {
    try {
      await window.autosermon['recorder:start'](kind, { [kind]: mimeType })
    } catch (err) {
      notify(kind, 'error', `Recording could not start. ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    /*
     * The main process announces the take before it answers, and the capture
     * follows announcements from anywhere (the effect in useMediaCapture): by
     * now it may already have started an encoder for this very take. A second
     * one here wrote into the same file, two streams interleaved, and only
     * this one heard Stop.
     */
    if (entries[kind].recorder) return
  }

  const config: MediaRecorderOptions = {}
  if (mimeType) config.mimeType = mimeType
  if (kind === 'video' && opts.videoBitrate) config.videoBitsPerSecond = opts.videoBitrate

  const source = kind === 'audio' ? new MediaStream(e.stream.getAudioTracks()) : e.stream

  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(source, config)
  } catch (err) {
    notify(kind, 'error', `Recording could not start. ${err instanceof Error ? err.message : String(err)}`)
    if (opts.viaIpc) await window.autosermon['recorder:stop'](kind).catch(() => undefined)
    return
  }

  e.mimeType = recorder.mimeType || mimeType
  e.skipStop = false

  recorder.ondataavailable = (ev: BlobEvent): void => {
    if (!ev.data || ev.data.size === 0) return
    runChain(kind, async () => {
      const buffer = await ev.data.arrayBuffer()
      await window.autosermon['recorder:writeChunk'](kind, buffer)
    })
  }

  recorder.onerror = (): void => {
    notify(kind, 'error', `The ${kind} recording stopped unexpectedly.`)
    void stopRecording(kind, true)
  }

  recorder.onstop = (): void => {
    const skip = entries[kind].skipStop
    entries[kind].recorder = null
    entries[kind].paused = false
    entries[kind].skipStop = false
    runChain(
      kind,
      async () => {
        if (!skip) await window.autosermon['recorder:stop'](kind)
      },
      skip
    )
    emit(kind)
  }

  e.recorder = recorder
  e.paused = false
  // 1s timeslice: the main process gets a steady stream of writable chunks.
  recorder.start(1000)
  emit(kind)
}

const stopRecording = async (kind: CaptureKind, viaIpc: boolean): Promise<void> => {
  const e = entries[kind]
  if (!e.recorder) {
    if (viaIpc) await window.autosermon['recorder:stop'](kind).catch(() => undefined)
    return
  }
  e.skipStop = !viaIpc
  try {
    e.recorder.stop()
  } catch {
    e.recorder = null
    emit(kind)
  }
}

/**
 * Stops takes the way the Recorder screen's Stop does: the encoder first, so
 * the last of its data is written, and then the file is closed.
 *
 * Shift+R used to ask the main process to close the file first, and whatever
 * the encoder still held arrived after it was closed and was thrown away: the
 * last half second of a WebM take, and every byte of a short MP4 one on a
 * camera whose H.264 encoder takes three seconds and more to hand anything
 * over (measured on a 1080p capture device).
 */
export const stopTakes = async (kinds: CaptureKind[]): Promise<void> => {
  for (const kind of kinds) await stopRecording(kind, true)
}

const pauseRecording = async (kind: CaptureKind, viaIpc: boolean): Promise<void> => {
  const e = entries[kind]
  if (!e.recorder) return
  const resuming = e.recorder.state === 'paused'
  try {
    if (resuming) e.recorder.resume()
    else e.recorder.pause()
  } catch {
    return
  }
  e.paused = !resuming
  emit(kind)
  if (viaIpc) {
    try {
      await window.autosermon['recorder:pause'](kind)
    } catch (err) {
      notify(kind, 'warn', `Could not pause the recording. ${err instanceof Error ? err.message : ''}`)
    }
  }
}

/* ----------------------------------------------------------- hook */

export function useMediaCapture(options: UseMediaCaptureOptions): MediaCapture {
  const { kind, active, videoDeviceId, audioDeviceId, videoBitrate, desired = 'idle', onNotice } = options
  const [, force] = useState(0)
  const bitrateRef = useRef(videoBitrate)
  bitrateRef.current = videoBitrate

  entries[kind].notify = onNotice ?? null

  useEffect(() => {
    const fn = (): void => force((n) => (n + 1) % 1_000_000)
    const set = listeners[kind]
    set.add(fn)
    return () => {
      set.delete(fn)
    }
  }, [kind])

  const key = `${videoDeviceId ?? ''}|${audioDeviceId ?? ''}`
  const recordingNow = entries[kind].recorder !== null

  /*
   * A device picked while the last one is still opening opens at once: the
   * newer open makes the older one give up its stream (the gen check), so the
   * preview and the next take follow the picker. A take keeps its device; one
   * picked meanwhile opens when it ends.
   */
  useEffect(() => {
    const e = entries[kind]
    if (!active) {
      if (!e.recorder && (e.stream || e.status !== 'off')) releaseCapture(kind)
      return
    }
    if (e.recorder) return
    if (e.status === 'live' && e.key === key) return
    void openCapture(kind, { key, videoDeviceId, audioDeviceId })
  }, [kind, active, key, videoDeviceId, audioDeviceId, recordingNow])

  // Release the device when the screen goes away — but never a live take.
  useEffect(
    () => () => {
      if (!entries[kind].recorder) releaseCapture(kind)
    },
    [kind]
  )

  // Follow transport changes that originated elsewhere (hotkey, remote, menu).
  const statusNow = entries[kind].status
  const lastDesired = useRef<TransportState>('idle')
  useEffect(() => {
    const e = entries[kind]
    if (desired === lastDesired.current) return
    if (desired === 'recording' && !e.recorder) {
      /*
       * The device could not be opened — no camera at all, or one another
       * program holds. The take the main process opened would run its clock
       * on nothing until someone stopped it and found an empty file, so it is
       * closed now, and the operator is told why.
       */
      if (e.status === 'error') {
        lastDesired.current = desired
        const device = kind === 'video' ? 'camera' : 'microphone'
        notify(kind, 'error', `Nothing is being recorded: the ${device} could not be opened. ${e.error?.detail ?? ''}`.trim())
        void window.autosermon['recorder:stop'](kind).catch(() => undefined)
        return
      }
      // Wait for the device: this effect re-runs when the status changes.
      if (e.status !== 'live') return
      lastDesired.current = desired
      void startRecording(kind, { viaIpc: false, videoBitrate: bitrateRef.current })
      return
    }
    lastDesired.current = desired
    if (desired === 'idle' && e.recorder) void stopRecording(kind, false)
    else if (desired === 'paused' && e.recorder?.state === 'recording') void pauseRecording(kind, false)
    else if (desired === 'recording' && e.recorder?.state === 'paused') void pauseRecording(kind, false)
  }, [kind, desired, statusNow])

  const e = entries[kind]

  const start = useCallback(
    () => startRecording(kind, { viaIpc: true, videoBitrate: bitrateRef.current }),
    [kind]
  )
  const stop = useCallback(() => stopRecording(kind, true), [kind])
  const togglePause = useCallback(() => pauseRecording(kind, true), [kind])
  const retry = useCallback(
    () => openCapture(kind, { key, videoDeviceId, audioDeviceId }),
    [kind, key, videoDeviceId, audioDeviceId]
  )

  const getLevel = useCallback((): number => {
    const cur = entries[kind]
    if (!cur.analyser || !cur.buffer) return 0
    cur.analyser.getByteTimeDomainData(cur.buffer)
    let sum = 0
    for (let i = 0; i < cur.buffer.length; i += 1) {
      const v = (cur.buffer[i] - 128) / 128
      sum += v * v
    }
    return Math.min(1, Math.sqrt(sum / cur.buffer.length) * 3.2)
  }, [kind])

  const getBars = useCallback(
    (count: number): number[] => {
      const cur = entries[kind]
      if (!cur.analyser || !cur.buffer) return new Array<number>(count).fill(0)
      cur.analyser.getByteTimeDomainData(cur.buffer)
      const bucket = Math.floor(cur.buffer.length / count) || 1
      const out = new Array<number>(count).fill(0)
      for (let b = 0; b < count; b += 1) {
        let peak = 0
        for (let i = b * bucket; i < (b + 1) * bucket && i < cur.buffer.length; i += 1) {
          peak = Math.max(peak, Math.abs(cur.buffer[i] - 128) / 128)
        }
        out[b] = Math.min(1, peak * 2.4)
      }
      return out
    },
    [kind]
  )

  return {
    status: e.status,
    error: e.error,
    stream: e.stream,
    recording: e.recorder !== null,
    paused: e.paused,
    audioMissing: e.audioMissing,
    hasAudio: (e.stream?.getAudioTracks().length ?? 0) > 0,
    formatLabel: formatLabel(kind, e.mimeType || pickMimeType(kind), videoBitrate),
    start,
    stop,
    togglePause,
    retry,
    getLevel,
    getBars
  }
}

/* -------------------------------------------------------- devices */

export interface MediaDeviceOption {
  id: string
  label: string
}

export interface MediaDevices {
  cameras: MediaDeviceOption[]
  microphones: MediaDeviceOption[]
  /** Set when the device list itself could not be read. */
  error: string | null
  /** Reads the lists again; false when they could not be read. */
  refresh: () => Promise<boolean>
}

/** Live device lists straight from the browser, refreshed on devicechange. */
export function useMediaDevices(): MediaDevices {
  const [cameras, setCameras] = useState<MediaDeviceOption[]>([])
  const [microphones, setMicrophones] = useState<MediaDeviceOption[]>([])
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<boolean> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setError('Not supported on this computer.')
      return false
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices()
      const map = (list: MediaDeviceInfo[], noun: string): MediaDeviceOption[] =>
        list.map((d, i) => ({ id: d.deviceId || 'default', label: d.label || `${noun} ${i + 1}` }))
      setCameras(map(all.filter((d) => d.kind === 'videoinput'), 'Camera'))
      setMicrophones(map(all.filter((d) => d.kind === 'audioinput'), 'Microphone'))
      setError(null)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    }
  }, [])

  useEffect(() => {
    void refresh()
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return
    const onChange = (): void => void refresh()
    navigator.mediaDevices.addEventListener('devicechange', onChange)
    return () => navigator.mediaDevices.removeEventListener('devicechange', onChange)
  }, [refresh])

  return { cameras, microphones, error, refresh }
}
