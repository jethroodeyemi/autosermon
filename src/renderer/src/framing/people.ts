/**
 * Finding people in a video input's picture, for Auto framing: the small
 * detector automatic switching counts people with (EfficientDet Lite0,
 * through MediaPipe, stream/watcher.ts), run in a worker of its own
 * (people.worker.ts) so the operator window's controls never wait on it.
 *
 * A look at the whole picture finds everyone; while someone is followed,
 * most looks are at the part of the picture around them, drawn larger, so a
 * preacher small in a wide shot is still found every time.
 */
import { tr } from '@shared/i18n'
import type { PersonBox } from '@shared/framing'
import PersonWorker from './people.worker?worker'
import type { FromWorker, ToWorker } from './people.worker'

const FULL_W = 320
const NEAR_SIDE = 256
/** The part looked at around someone, in their own heights. */
const NEAR_SPAN = 2.6

type Boxes = Extract<FromWorker, { type: 'found' }>['boxes']

/** The detector, in its worker, shared by every input followed. */
export class Detector {
  private readonly worker = new PersonWorker()
  private readonly waiting = new Map<number, { resolve: (b: Boxes) => void; reject: (e: Error) => void }>()
  private next = 1
  readonly ready: Promise<void>

  constructor() {
    let failed: (err: Error) => void = () => undefined
    this.ready = new Promise<void>((resolve, reject) => {
      failed = reject
      this.worker.onmessage = (e: MessageEvent<FromWorker>): void => {
        const msg = e.data
        if (msg.type === 'ready') resolve()
        else if (msg.type === 'failed') reject(new Error(msg.message ?? tr('This computer has no 3D graphics support')))
        else {
          const w = this.waiting.get(msg.id)
          this.waiting.delete(msg.id)
          if (!w) return
          if (msg.type === 'found') w.resolve(msg.boxes)
          else w.reject(new Error(msg.message))
        }
      }
      this.worker.onerror = (e: ErrorEvent): void => reject(new Error(e.message || tr('The person detector stopped')))
    })
    void (async () => {
      // The detector is downloaded once, the first time anything looks for people.
      const files = await window.autosermon['stream:visionFiles']().catch(() => null)
      if (!files) return failed(new Error(tr('Could not download the person detector. Check the internet connection')))
      const init: ToWorker = { type: 'init', loader: files.loader, wasm: files.wasm, model: files.model }
      this.worker.postMessage(init, [files.wasm, files.model])
    })()
  }

  detect(image: ImageBitmap): Promise<Boxes> {
    const id = this.next++
    return new Promise<Boxes>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      const msg: ToWorker = { type: 'detect', id, image }
      this.worker.postMessage(msg, [image])
    })
  }

  close(): void {
    this.worker.terminate()
    for (const w of this.waiting.values()) w.reject(new Error(tr('The person detector stopped')))
    this.waiting.clear()
  }
}

let shared: Detector | null = null
let users = 0

/** The detector, loaded on first use; rejects with why it cannot be, and is tried afresh next time. */
export const personDetector = async (): Promise<Detector> => {
  const d = (shared ??= new Detector())
  try {
    await d.ready
    return d
  } catch (err) {
    if (shared === d) shared = null
    d.close()
    throw err
  }
}

/**
 * Held while an input is followed; the last to let go lets the detector go,
 * since its worker holds the model and the runtime.
 */
export const holdPersonDetector = (): (() => void) => {
  users++
  let done = false
  return () => {
    if (done) return
    done = true
    if (--users > 0) return
    shared?.close()
    shared = null
  }
}

/**
 * The people in `video`'s picture, as parts of its width and height; with
 * `near`, in the part of it around that box (and nobody outside it).
 * Mirrored pictures are found as they are shown.
 */
export const findPeople = async (detector: Detector, video: HTMLVideoElement, near: PersonBox | null, mirror: boolean): Promise<PersonBox[]> => {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!(vw > 0 && vh > 0)) return []
  let sx = 0
  let sy = 0
  let sw = vw
  let sh = vh
  let cw = FULL_W
  let ch = Math.max(1, Math.round((FULL_W * vh) / vw))
  if (near) {
    // A square around them, in the picture as the camera gives it.
    const side = Math.min(vw, vh, Math.max(near.h * vh * NEAR_SPAN, vh * 0.25))
    const cx = (mirror ? 1 - (near.x + near.w / 2) : near.x + near.w / 2) * vw
    const cy = (near.y + near.h / 2) * vh
    sw = side
    sh = side
    sx = Math.min(vw - side, Math.max(0, cx - side / 2))
    sy = Math.min(vh - side, Math.max(0, cy - side / 2))
    cw = NEAR_SIDE
    ch = NEAR_SIDE
  }
  const image = await createImageBitmap(video, sx, sy, sw, sh, { resizeWidth: cw, resizeHeight: ch, resizeQuality: 'medium' })
  const boxes = await detector.detect(image)
  return boxes.map((b) => {
    const x = (sx + (b.x / cw) * sw) / vw
    const w = ((b.w / cw) * sw) / vw
    return { x: mirror ? 1 - x - w : x, y: (sy + (b.y / ch) * sh) / vh, w, h: ((b.h / ch) * sh) / vh, score: b.score }
  })
}
