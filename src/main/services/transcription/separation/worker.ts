/**
 * The voice separator, in a process of its own.
 *
 * Each run of the model is about 0.6 s on the graphics card and 0.2 s of
 * arithmetic here either side of it, every 1.5 s while the room sings — none of
 * which may hold up the speech engine or the main process. And a process, not a
 * thread: the speech engine has already loaded its own onnxruntime.dll into the
 * app, and Windows hands a second library of that name the one already loaded —
 * a different version, which cannot run this one's binding. Electron's utility
 * process has its own. Built as its own entry (out/main/separation-worker.js,
 * unpacked from the asar archive) and loading onnxruntime from the install
 * directory the driver passes in; a worker thread still works, for tests.
 *
 * Messages in:  { type: 'audio', samples } | { type: 'start', from } | { type: 'stop' }
 * Messages out: ready | vocals | error — `from` and `samples` on the app's
 * 16 kHz timeline, sample for sample.
 */
import { parentPort, workerData } from 'node:worker_threads'
import { createRequire } from 'node:module'
import path from 'node:path'
import { MDX } from './dsp'
import { StreamingSeparator, type Separated } from './stream'

export interface SeparatorConfig {
  /** Directory holding node_modules/onnxruntime-node. */
  runtimeDir: string
  modelPath: string
  hop: number
  lookahead: number
}

export type SeparatorOut =
  | { type: 'ready'; loadMs: number; provider: string }
  | { type: 'vocals'; from: number; samples: Float32Array; runMs: number }
  | { type: 'error'; message: string; fatal: boolean }

/** Electron's utility process: its channel to the app, and the config as its first argument. */
const utility = (process as unknown as { parentPort?: { on: (e: 'message', cb: (m: { data: unknown }) => void) => void; postMessage: (m: unknown) => void } })
  .parentPort
const cfg: SeparatorConfig | undefined = utility ? JSON.parse(process.argv[2] ?? 'null') : (workerData as SeparatorConfig)
const post = (m: SeparatorOut, transfer?: ArrayBuffer[]): void => {
  if (utility) utility.postMessage(m)
  else parentPort?.postMessage(m, transfer ?? [])
}
const onMessage = (handle: (m: { type: string; samples?: Float32Array; from?: number }) => void): void => {
  if (utility) utility.on('message', (e) => handle(e.data as { type: string; samples?: Float32Array; from?: number }))
  else parentPort?.on('message', handle)
}

const main = async (): Promise<void> => {
  const t0 = Date.now()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ort: any = createRequire(path.join(cfg!.runtimeDir, 'index.js'))('onnxruntime-node')
  const session = await ort.InferenceSession.create(cfg!.modelPath, { executionProviders: ['dml'], graphOptimizationLevel: 'all' })
  const input: string = session.inputNames[0]
  let lastRunMs = 0
  const separator = new StreamingSeparator(
    async (spec) => {
      const t = Date.now()
      const out = await session.run({ [input]: new ort.Tensor('float32', spec, [1, 4, MDX.dimF, MDX.dimT]) })
      lastRunMs = Date.now() - t
      return (Object.values(out)[0] as { data: Float32Array }).data
    },
    { hop: cfg!.hop, lookahead: cfg!.lookahead }
  )
  // The first run compiles the graph for the card; do it now, not in the first song.
  await session.run({ [input]: new ort.Tensor('float32', new Float32Array(4 * MDX.dimF * MDX.dimT), [1, 4, MDX.dimF, MDX.dimT]) })

  const send = (pieces: Separated[]): void => {
    for (const p of pieces) post({ type: 'vocals', from: p.from, samples: p.samples, runMs: lastRunMs }, [p.samples.buffer as ArrayBuffer])
  }
  let stepping = false
  const step = async (): Promise<void> => {
    if (stepping) return
    stepping = true
    try {
      send(await separator.step())
    } catch (err) {
      post({ type: 'error', message: `separating failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
    } finally {
      stepping = false
    }
  }

  onMessage((m) => {
    if (m.type === 'audio' && m.samples) {
      separator.push(m.samples)
      void step()
    } else if (m.type === 'start') {
      separator.start(m.from ?? 0)
      void step()
    } else if (m.type === 'stop') {
      send(separator.stop())
    }
  })
  post({ type: 'ready', loadMs: Date.now() - t0, provider: 'dml' })
}

if ((utility || parentPort) && cfg && typeof cfg.runtimeDir === 'string') {
  main().catch((err) => post({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: true }))
}
