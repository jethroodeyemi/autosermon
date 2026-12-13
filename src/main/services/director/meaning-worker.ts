/**
 * What a few words mean, in a thread of its own (see meaning.ts).
 *
 * A small sentence model, e5-small-v2 in int8, run by onnxruntime-web on
 * WebAssembly with one thread: about 50 ms for six seconds of speech on the
 * laptop it was measured on (Dec 2026). WebAssembly and not the native
 * runtime, for two reasons. The speech engine loads its own onnxruntime.dll
 * into this process, of another version, and Windows will not load a second
 * one of the same name beside it. And WebAssembly works the numbers out the
 * same on every machine, so the deck moves in the app where it moved in the
 * replays it was measured on: the native runtime's int8 arithmetic gave the
 * same sentences similarities up to 0.04 apart from these. For the same
 * reason the runtime's version is pinned (package.json, 1.31.1): the deck's
 * thresholds were measured with its arithmetic.
 *
 * Built as its own entry (out/main/meaning-worker.js), the runtime's script
 * bundled in, unpacked from the asar archive with the runtime's WebAssembly
 * (out/main/meaning/), because a worker thread cannot be started from inside
 * it.
 *
 * Messages in:  { id, texts }
 * Messages out: { ready: true } | { id, vectors } | { failed: message }
 */
import { parentPort, workerData } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as ort from 'onnxruntime-web'
import { vocabularyOf, wordPieces } from './wordpiece'

export interface MeaningWorkerConfig {
  /** The folder of the runtime's WebAssembly and the script that loads it (see electron.vite.config.ts). */
  runtime: string
  model: string
  tokenizer: string
  /** Put before every text, as the model was trained to read it ("query: "). */
  prefix: string
}

/** The longest the model reads, its [CLS] and [SEP] counted: as the replays read it. */
const MAX_PIECES = 128

const config = workerData as MeaningWorkerConfig
const port = parentPort!

const start = async (): Promise<void> => {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = {
    mjs: pathToFileURL(path.join(config.runtime, 'ort-wasm-simd-threaded.mjs')).href,
    wasm: pathToFileURL(path.join(config.runtime, 'ort-wasm-simd-threaded.wasm')).href
  }
  const vocab = vocabularyOf(JSON.parse(readFileSync(config.tokenizer, 'utf8')))
  const session = await ort.InferenceSession.create(readFileSync(config.model), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  const typed = session.inputNames.includes('token_type_ids')

  /** The mean of the model's last layer over the pieces, at length 1. */
  const meaning = async (text: string): Promise<Float32Array> => {
    const ids = [vocab.cls, ...wordPieces(config.prefix + text, vocab).slice(0, MAX_PIECES - 2), vocab.sep]
    const n = ids.length
    const feeds: Record<string, ort.Tensor> = {
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, (id) => BigInt(id)), [1, n]),
      attention_mask: new ort.Tensor('int64', new BigInt64Array(n).fill(1n), [1, n])
    }
    if (typed) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(n), [1, n])
    const out = await session.run(feeds)
    const last = out[session.outputNames[0]!]!.data as Float32Array
    const dims = last.length / n
    const v = new Float32Array(dims)
    for (let i = 0; i < n; i += 1) for (let d = 0; d < dims; d += 1) v[d]! += last[i * dims + d]! / n
    let norm = 0
    for (let d = 0; d < dims; d += 1) norm += v[d]! * v[d]!
    norm = Math.sqrt(norm) || 1
    for (let d = 0; d < dims; d += 1) v[d]! /= norm
    return v
  }

  port.on('message', (message: { id: number; texts: string[] }) => {
    void (async () => {
      const vectors: Float32Array[] = []
      for (const text of message.texts) vectors.push(await meaning(text))
      port.postMessage({ id: message.id, vectors }, vectors.map((v) => v.buffer as ArrayBuffer))
    })().catch((err: unknown) => port.postMessage({ failed: err instanceof Error ? err.message : String(err) }))
  })
  port.postMessage({ ready: true })
}

start().catch((err: unknown) => port.postMessage({ failed: err instanceof Error ? err.message : String(err) }))
