/**
 * What each source shows, for automatic switching: how much of it is moving,
 * and how many people are in it.
 *
 * Movement is the share of a small, grey copy of the picture that changed
 * since the last look, which costs next to nothing. People are counted by a
 * small detector (EfficientDet Lite0, through MediaPipe) on one source at a
 * time in turn, so eight cameras cost no more than one. A source can be a
 * whole camera, or one window of an ATEM's multiview.
 */
import { tr } from '@shared/i18n'
import { ObjectDetector } from '@mediapipe/tasks-vision'

export interface WatchedSource {
  key: string
  label: string
  video: HTMLVideoElement
  /** The part of the video that is this source, as fractions; the whole picture when absent. */
  crop?: { x: number; y: number; w: number; h: number }
}

export interface Seen {
  people: number | null
  motion: number
}

const MOTION_W = 80
const MOTION_H = 45
/** A pixel this much brighter or darker than last time has changed. */
const MOTION_STEP = 22
/** How far each new measure moves the average: movement is a run, not one frame. */
const MOTION_EASE = 0.5
const DETECT_W = 320
const DETECT_H = 180
/** A count this old no longer says who is there. */
const PEOPLE_STALE_MS = 12_000

/** The detector uploads every frame through WebGL, so without it nobody can be counted. */
const canDrawWebGL = (): boolean => {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return !!gl
}

const hasFrame = (v: HTMLVideoElement): boolean => v.readyState >= 2 && v.videoWidth > 0

const sourceRect = (s: WatchedSource): [number, number, number, number] => {
  const v = s.video
  const c = s.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  return [c.x * v.videoWidth, c.y * v.videoHeight, c.w * v.videoWidth, c.h * v.videoHeight]
}

export class Watcher {
  private detector: ObjectDetector | null = null
  private loading: Promise<void> | null = null
  private readonly small = Object.assign(document.createElement('canvas'), { width: MOTION_W, height: MOTION_H })
  private readonly smallCtx = this.small.getContext('2d', { willReadFrequently: true })!
  private readonly big = Object.assign(document.createElement('canvas'), { width: DETECT_W, height: DETECT_H })
  private readonly bigCtx = this.big.getContext('2d')!
  private readonly last = new Map<string, Uint8Array>()
  private readonly motion = new Map<string, number>()
  private readonly people = new Map<string, { n: number; at: number }>()
  private turn = 0
  /** Why the detector could not start, if it could not; movement is still measured. */
  error: string | null = null

  /** Loads the detector once; until it is ready, sources are watched for movement only. */
  load(): Promise<void> {
    this.loading ??= (async () => {
      try {
        if (!canDrawWebGL()) throw new Error(tr('this computer has no 3D graphics support'))
        const files = await window.autosermon['stream:visionFiles']()
        const loader = URL.createObjectURL(new Blob([files.loader], { type: 'text/javascript' }))
        const wasm = URL.createObjectURL(new Blob([files.wasm], { type: 'application/wasm' }))
        this.detector = await ObjectDetector.createFromOptions(
          { wasmLoaderPath: loader, wasmBinaryPath: wasm },
          {
            baseOptions: { modelAssetBuffer: new Uint8Array(files.model), delegate: 'CPU' },
            runningMode: 'IMAGE',
            scoreThreshold: 0.35,
            maxResults: 12,
            categoryAllowlist: ['person']
          }
        )
        this.error = null
      } catch (err) {
        this.error = tr('People cannot be counted: {reason}', { reason: err instanceof Error ? err.message : String(err) })
        this.loading = null
      }
    })()
    return this.loading
  }

  private measureMotion(s: WatchedSource): number {
    const [sx, sy, sw, sh] = sourceRect(s)
    this.smallCtx.drawImage(s.video, sx, sy, sw, sh, 0, 0, MOTION_W, MOTION_H)
    const rgba = this.smallCtx.getImageData(0, 0, MOTION_W, MOTION_H).data
    const grey = new Uint8Array(MOTION_W * MOTION_H)
    for (let i = 0, p = 0; p < grey.length; i += 4, p++) grey[p] = (rgba[i] * 3 + rgba[i + 1] * 6 + rgba[i + 2]) / 10
    const before = this.last.get(s.key)
    this.last.set(s.key, grey)
    if (!before) return 0
    let changed = 0
    for (let p = 0; p < grey.length; p++) if (Math.abs(grey[p] - before[p]) > MOTION_STEP) changed++
    const now = changed / grey.length
    const eased = (this.motion.get(s.key) ?? now) * (1 - MOTION_EASE) + now * MOTION_EASE
    this.motion.set(s.key, eased)
    return eased
  }

  private countPeople(s: WatchedSource): void {
    if (!this.detector) return
    const [sx, sy, sw, sh] = sourceRect(s)
    this.bigCtx.drawImage(s.video, sx, sy, sw, sh, 0, 0, DETECT_W, DETECT_H)
    try {
      const result = this.detector.detect(this.big)
      this.people.set(s.key, { n: result.detections.length, at: performance.now() })
      this.error = null
    } catch (err) {
      this.error = tr('People cannot be counted: {reason}', { reason: err instanceof Error ? err.message : String(err) })
    }
  }

  /** One look at every source: movement on all, people on the next in turn. */
  look(sources: readonly WatchedSource[]): Record<string, Seen> {
    const out: Record<string, Seen> = {}
    const ready = sources.filter((s) => hasFrame(s.video))
    if (ready.length && this.detector) {
      this.countPeople(ready[this.turn % ready.length])
      this.turn++
    }
    const now = performance.now()
    for (const s of ready) {
      const counted = this.people.get(s.key)
      out[s.key] = {
        motion: this.measureMotion(s),
        people: counted && now - counted.at < PEOPLE_STALE_MS ? counted.n : null
      }
    }
    return out
  }

  /** Every source side by side, each labelled, as a JPEG for the online model. */
  still(sources: readonly WatchedSource[]): { image: string; tiles: Array<{ source: string; label: string }> } | null {
    const ready = sources.filter((s) => hasFrame(s.video))
    if (!ready.length) return null
    const cols = Math.ceil(Math.sqrt(ready.length))
    const rows = Math.ceil(ready.length / cols)
    const tw = 320
    const th = 180
    const canvas = Object.assign(document.createElement('canvas'), { width: cols * tw, height: rows * th })
    const g = canvas.getContext('2d')!
    g.fillStyle = '#000'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.font = 'bold 18px sans-serif'
    g.textBaseline = 'top'
    ready.forEach((s, i) => {
      const x = (i % cols) * tw
      const y = Math.floor(i / cols) * th
      const [sx, sy, sw, sh] = sourceRect(s)
      g.drawImage(s.video, sx, sy, sw, sh, x, y, tw, th)
      const w = g.measureText(s.label).width + 12
      g.fillStyle = 'rgba(0,0,0,0.75)'
      g.fillRect(x, y, w, 26)
      g.fillStyle = '#fff'
      g.fillText(s.label, x + 6, y + 4)
    })
    return { image: canvas.toDataURL('image/jpeg', 0.72), tiles: ready.map((s) => ({ source: s.key, label: s.label })) }
  }

  forget(keys: readonly string[]): void {
    const keep = new Set(keys)
    for (const map of [this.last, this.motion, this.people] as Array<Map<string, unknown>>) {
      for (const k of [...map.keys()]) if (!keep.has(k)) map.delete(k)
    }
  }

  close(): void {
    this.detector?.close()
    this.detector = null
    this.loading = null
  }
}
