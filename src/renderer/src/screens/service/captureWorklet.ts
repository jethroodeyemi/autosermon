/**
 * The microphone capture's audio-thread half.
 *
 * Runs in the AudioWorklet scope, not the window: it cuts the microphone into
 * 100 ms PCM16 chunks (captureDsp) and posts each one, transferred, to the
 * window, which only forwards it to the main process. A long task on the
 * window's thread — a big library opening, the slide editor — used to stall
 * the ScriptProcessor that did this there, and the audio that arrived in the
 * meantime was lost, with the words in it. Posted chunks wait in the queue
 * instead.
 *
 * Loaded with `?worker&url`, so Vite bundles it with what it imports.
 */
import { CAPTURE_PROCESSOR, PcmChunker, TARGET_RATE } from './captureDsp'

/** The worklet scope's globals, which the window's type library does not describe. */
interface WorkletProcessor {
  readonly port: MessagePort
}
declare const AudioWorkletProcessor: { prototype: WorkletProcessor; new (): WorkletProcessor }
declare const sampleRate: number
declare function registerProcessor(name: string, processor: new () => WorkletProcessor): void

class CaptureProcessor extends AudioWorkletProcessor {
  private stopped = false
  private readonly chunker = new PcmChunker(sampleRate / TARGET_RATE, (pcm) => {
    this.port.postMessage(pcm.buffer, [pcm.buffer])
  })

  constructor() {
    super()
    this.port.onmessage = (e: MessageEvent) => {
      if (e.data === 'stop') this.stopped = true
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0]
    if (channel && channel.length > 0) this.chunker.push(channel)
    // False lets the node be collected once the window has let go of it.
    return !this.stopped
  }
}

registerProcessor(CAPTURE_PROCESSOR, CaptureProcessor)
