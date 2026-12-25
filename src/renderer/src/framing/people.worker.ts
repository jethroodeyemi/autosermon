/**
 * The person detector for Auto framing, off the operator window's thread
 * (framing/people.ts): a look takes tens of milliseconds, and taken a few
 * times a second on the window's own thread it would make the controls
 * stutter.
 *
 * A worker of its own also runs the detector's WebAssembly, which the
 * window's content security policy does not allow there.
 *
 * Loaded with `?worker`, so Vite bundles it with what it imports.
 */
import { ObjectDetector } from '@mediapipe/tasks-vision'

export type ToWorker =
  | { type: 'init'; loader: string; wasm: ArrayBuffer; model: ArrayBuffer }
  | { type: 'detect'; id: number; image: ImageBitmap }

export type FromWorker =
  | { type: 'ready' }
  | { type: 'failed'; message: string | null }
  | { type: 'found'; id: number; boxes: Array<{ x: number; y: number; w: number; h: number; score: number }> }
  | { type: 'error'; id: number; message: string }

/** The worker scope's globals, which the window's type library does not describe. */
declare const self: { postMessage: (message: FromWorker) => void; onmessage: ((e: MessageEvent<ToWorker>) => void) | null }

let detector: ObjectDetector | null = null

const say = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** The detector uploads every frame through WebGL, so without it nobody can be found. */
const canDrawWebGL = (): boolean => {
  if (typeof OffscreenCanvas === 'undefined') return false
  const canvas = new OffscreenCanvas(1, 1)
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  return !!gl
}

self.onmessage = (e: MessageEvent<ToWorker>): void => {
  const msg = e.data
  if (msg.type === 'init') {
    void (async () => {
      try {
        // Said by people.ts: a worker has no language of its own.
        if (!canDrawWebGL()) {
          self.postMessage({ type: 'failed', message: null })
          return
        }
        const loader = URL.createObjectURL(new Blob([msg.loader], { type: 'text/javascript' }))
        const wasm = URL.createObjectURL(new Blob([msg.wasm], { type: 'application/wasm' }))
        detector = await ObjectDetector.createFromOptions(
          { wasmLoaderPath: loader, wasmBinaryPath: wasm },
          {
            baseOptions: { modelAssetBuffer: new Uint8Array(msg.model), delegate: 'CPU' },
            runningMode: 'IMAGE',
            scoreThreshold: 0.4,
            maxResults: 8,
            categoryAllowlist: ['person']
          }
        )
        self.postMessage({ type: 'ready' })
      } catch (err) {
        self.postMessage({ type: 'failed', message: say(err) })
      }
    })()
    return
  }
  if (msg.type === 'detect') {
    try {
      if (!detector) throw new Error('The person detector is not loaded')
      const found = detector.detect(msg.image).detections
      const boxes = found.flatMap((d) =>
        d.boundingBox ? [{ x: d.boundingBox.originX, y: d.boundingBox.originY, w: d.boundingBox.width, h: d.boundingBox.height, score: d.categories[0]?.score ?? 0 }] : []
      )
      self.postMessage({ type: 'found', id: msg.id, boxes })
    } catch (err) {
      self.postMessage({ type: 'error', id: msg.id, message: say(err) })
    } finally {
      msg.image.close()
    }
  }
}
