/**
 * The file formats this computer can record in, tested rather than asked.
 *
 * `MediaRecorder.isTypeSupported` answers true for H.264 in MP4 on machines
 * where recording it yields no data at all: the encoder accepts it, starts,
 * and never hands over a byte. Believed, it would mean a whole sermon in an
 * empty file with nothing on screen to say so. So each candidate makes a file
 * a moment long from a throwaway picture or sound, and the first one with
 * something in it is used, by this version of the app from then on.
 *
 * The graphics card's encoder takes a second or more to start the first time
 * the app uses it, and a tenth of that afterwards. So it is woken first: a
 * recording begun on it still asleep would hold its first picture until then.
 */
export type Part = 'video' | 'audio'

/** For the stream: ffmpeg passes the H.264 through untouched. */
export const STREAM_H264 = 'video/webm;codecs=h264,opus'
export const STREAM_VP8 = 'video/webm;codecs=vp8,opus'

/** Whether this computer can record H.264; without it the encoder makes the picture instead. */
export const canRecordH264 = (): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(STREAM_H264)

/*
 * MP4 with H.264 first: it plays on Windows, macOS, phones and in every
 * editor without installing anything, and a recording nobody can play is not
 * a recording. WebM stays for builds whose encoder cannot do MP4. The codecs
 * are always named: a bare `video/mp4` is VP9 inside an MP4, which few
 * players open.
 */
const CANDIDATES: Record<Part, string[]> = {
  video: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', STREAM_VP8, 'video/webm'],
  audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm']
}
/** How long the file made to test one is: the second time on a computer too busy for the first. */
const PROOF_MS = [250, 1000]
/** How long after its end it is waited for. */
const PROOF_WAIT_MS = 1000
/** More than an MP4's or a WebM's beginning, which is there before the first picture is. */
const PROOF_BYTES = 1000

/** Something to record for a moment. */
const throwaway = (part: Part): { stream: MediaStream; close: () => void } => {
  if (part === 'audio') {
    const context = new AudioContext()
    const out = context.createMediaStreamDestination()
    const tone = context.createOscillator()
    tone.connect(out)
    tone.start()
    return { stream: out.stream, close: () => void context.close() }
  }
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 180
  const paint = canvas.getContext('2d')
  let odd = false
  // A still canvas can encode to nothing at all.
  const timer = setInterval(() => {
    if (!paint) return
    odd = !odd
    paint.fillStyle = odd ? '#fff' : '#000'
    paint.fillRect(0, 0, canvas.width, canvas.height)
  }, 40)
  const stream = canvas.captureStream(25)
  return {
    stream,
    close: () => {
      clearInterval(timer)
      stream.getTracks().forEach((t) => t.stop())
    }
  }
}

const makesData = (part: Part, mimeType: string, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    let probe: { stream: MediaStream; close: () => void } | null = null
    let bytes = 0
    let settled = false
    const done = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      probe?.close()
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), ms + PROOF_WAIT_MS)
    try {
      probe = throwaway(part)
      const recorder = new MediaRecorder(probe.stream, { mimeType })
      recorder.ondataavailable = (e) => (bytes += e.data.size)
      recorder.onerror = () => done(false)
      // Ended, not listened to: an MP4 hands over nothing until seconds of it are ready, or it ends.
      recorder.onstop = () => done(bytes > PROOF_BYTES)
      recorder.start()
      setTimeout(() => recorder.state !== 'inactive' && recorder.stop(), ms)
    } catch {
      done(false)
    }
  })

/** How long an encoder is waited for. */
const WAKE_MS = 5000
let awake: Promise<void> | null = null

/** Starts the encoder once, and is done when something has come of it. */
const wakeEncoder = (): Promise<void> =>
  (awake ??= new Promise((resolve) => {
    const probe = throwaway('video')
    const timer = setTimeout(done, WAKE_MS)
    let recorder: MediaRecorder | null = null
    function done(): void {
      clearTimeout(timer)
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      probe.close()
      resolve()
    }
    try {
      recorder = new MediaRecorder(probe.stream, { mimeType: canRecordH264() ? STREAM_H264 : STREAM_VP8 })
      // The first byte of a WebM is there at once.
      recorder.ondataavailable = (e) => e.data.size > 1 && done()
      recorder.onerror = done
      recorder.start(50)
    } catch {
      done()
    }
  }))

const KEPT = 'autosermon:live:formats'

/** What this version of the app found to work here before. */
const kept = (): Partial<Record<Part, string>> => {
  try {
    const was = JSON.parse(localStorage.getItem(KEPT) ?? 'null') as { by: string; formats: Partial<Record<Part, string>> } | null
    return was?.by === navigator.userAgent ? was.formats : {}
  } catch {
    return {}
  }
}

const proven: Partial<Record<Part, Promise<string>>> = {}

/** The format to record a part in; '' leaves it to the browser, and the file is named from its bytes. */
export const provenFormat = (part: Part): Promise<string> =>
  (proven[part] ??= (async () => {
    if (typeof MediaRecorder === 'undefined') return ''
    if (part === 'video') await wakeEncoder()
    const able = CANDIDATES[part].filter((c) => MediaRecorder.isTypeSupported(c))
    const before = kept()[part]
    if (before && able.includes(before)) return before
    for (const candidate of able) {
      for (const ms of PROOF_MS) {
        if (!(await makesData(part, candidate, ms))) continue
        // A second choice is not kept: the first is tried again the next time.
        if (candidate === able[0]) localStorage.setItem(KEPT, JSON.stringify({ by: navigator.userAgent, formats: { ...kept(), [part]: candidate } }))
        return candidate
      }
    }
    return ''
  })())

/** A recording came to nothing: they are tested again before the next. */
export const forgetFormats = (): void => {
  localStorage.removeItem(KEPT)
  for (const part of Object.keys(proven) as Part[]) delete proven[part]
}
