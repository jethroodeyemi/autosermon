/**
 * The NVIDIA engine, in a thread of its own.
 *
 * sherpa-onnx's streaming decode is synchronous: about 165 ms of work for
 * every 560 ms of audio, which on the main process is 165 ms in which no IPC
 * is answered and no audio is delivered. So both models live here, in a
 * worker thread, and the driver only ever posts audio in and reads lines out.
 *
 * Built as its own entry (out/main/nvidia-worker.js, unpacked from the asar
 * archive in an installed app, because a worker thread cannot be started from
 * inside one). It imports nothing but Node's own modules: the addon is
 * required from the install directory the driver passes in.
 *
 * Messages in:  { type: 'audio', samples: Float32Array } | { type: 'finish' }
 *               | { type: 'abandon' } | { type: 'sung', from } | { type: 'spoken', from }
 * Messages out: ready | partial | closed | settled | finished | error
 * — see driver.ts for what each means to the transcript.
 */
import { parentPort, workerData } from 'node:worker_threads'
import path from 'node:path'

const RATE = 16000
/** Audio kept for the settling pass: a sentence at its longest, and the context before it. */
const KEEP_SECONDS = 90
/** The shortest stretch heard as nothing that is still worth reading for words. */
const SILENT_READ_MIN_SECONDS = 1

export interface WorkerConfig {
  addonDir: string
  stream: { dir: string }
  settle: { dir: string }
  threads: number
  settleThreads: number
  /** Silence after speech that closes a sentence. */
  trailing: number
  /** Longest a sentence runs before it is closed anyway. */
  maxLine: number
  /** Seconds before a sentence the settling pass also hears, and then throws away. */
  context: number
  /** The same, for a sentence the room sang. */
  singingContext: number
  /** Seconds before a sentence the settling pass keeps, for a first word cut at the pause. */
  pad: number
  /**
   * Shared with the driver: 1 once a stop has stopped waiting for the audio
   * still queued here, which is then let go unread. A message would wait
   * behind all of it.
   */
  skip?: Int32Array
}

export type WorkerOut =
  | { type: 'ready'; loadMs: number }
  | { type: 'partial'; seq: number; text: string; from: number; to: number }
  | { type: 'closed'; seq: number; text: string; from: number; to: number }
  | { type: 'settled'; seq: number; text: string; from: number; to: number; ms: number; sung: boolean }
  | { type: 'finished' }
  | { type: 'error'; message: string; fatal: boolean }

/** The addon ships JSDoc, not declarations. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sherpa = any

const port = parentPort
const cfg = workerData as WorkerConfig
const post = (m: WorkerOut): void => port?.postMessage(m)

const transducer = (dir: string): Record<string, string> => ({
  encoder: path.join(dir, 'encoder.int8.onnx'),
  decoder: path.join(dir, 'decoder.int8.onnx'),
  joiner: path.join(dir, 'joiner.int8.onnx')
})

/**
 * Words of an offline result that reach `keepFrom` seconds into its audio.
 *
 * A word is kept whole when any piece of it is there. A sung word is held, and
 * the one the stream closed on often began more than the pad before the pause:
 * kept from its first piece alone, s16's choir lines opened on "ifest yourself"
 * and "uming fire" — 15 of 122 — while the sentence before, read up to the
 * pause, had mostly dropped the cut word.
 */
export const wordsFrom = (result: { text?: string; tokens?: string[]; timestamps?: number[] }, keepFrom: number): string => {
  const tokens = result.tokens ?? []
  const times = result.timestamps ?? []
  if (!tokens.length || tokens.length !== times.length) return (result.text ?? '').trim()
  const words: Array<{ text: string; last: number }> = []
  tokens.forEach((token, i) => {
    const word = words[words.length - 1]
    if (token.startsWith(' ') || !word) {
      words.push({ text: token.trim(), last: times[i] })
    } else {
      word.text += token
      word.last = times[i]
    }
  })
  return words
    .filter((w) => w.last >= keepFrom)
    .map((w) => w.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A reading without the last word of the sentence before it.
 *
 * The settling pass hears a few tenths of a second before each sentence, for
 * a first word cut at the pause, and sometimes what it hears there is the end
 * of the previous one. Live on s14 it wrote "First Kings. Kings 8:56 says", and
 * the repeated name was enough to lose 1 Kings 8:56. Only one word, only an
 * exact repeat, and only one that began in that re-heard stretch.
 */
export const withoutRepeat = (before: string, text: string): string => {
  const key = (w: string): string => w.toLowerCase().replace(/[^a-z0-9']/g, '')
  const last = key(before.trim().split(/\s+/).pop() ?? '')
  const words = text.trim().split(/\s+/)
  if (last && words.length > 1 && key(words[0]) === last) return words.slice(1).join(' ')
  return text.trim()
}

const main = async (): Promise<void> => {
  const t0 = Date.now()
  const sherpa: Sherpa = require(cfg.addonDir)
  const online: Sherpa = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: transducer(cfg.stream.dir),
      tokens: path.join(cfg.stream.dir, 'tokens.txt'),
      numThreads: cfg.threads,
      provider: 'cpu'
    },
    decodingMethod: 'greedy_search',
    enableEndpoint: true,
    rule1MinTrailingSilence: 2.4,
    rule2MinTrailingSilence: cfg.trailing,
    rule3MinUtteranceLength: cfg.maxLine
  })
  const offline: Sherpa = await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: transducer(cfg.settle.dir),
      tokens: path.join(cfg.settle.dir, 'tokens.txt'),
      numThreads: cfg.settleThreads,
      provider: 'cpu',
      modelType: 'nemo_transducer'
    }
  })
  let stream: Sherpa = online.createStream()

  /* The audio kept for settling: `buffer` holds seconds [bufferFrom, fed). */
  let chunks: Float32Array[] = []
  let bufferFrom = 0
  let fed = 0
  let lineFrom = 0
  let seq = 0
  let last = ''

  const audioBetween = (from: number, to: number): Float32Array => {
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const c of chunks) {
      all.set(c, at)
      at += c.length
    }
    const a = Math.max(0, Math.floor((from - bufferFrom) * RATE))
    const b = Math.max(a, Math.min(all.length, Math.floor((to - bufferFrom) * RATE)))
    return all.subarray(a, b)
  }

  /* The stretches the room sang, in seconds on this timeline; `to` open while it still is. */
  let sung: Array<{ from: number; to: number }> = []
  const sungDuring = (from: number, to: number): boolean => sung.some((s) => s.from < to && s.to > from)

  /* Settling, one sentence at a time and in order, off this thread's own loop. */
  const queue: Array<{ seq: number; text: string; from: number; to: number }> = []
  /** What the sentence before settled as, for a word heard twice across the pause. */
  let previous = ''
  let settling = false
  let finishing = false
  const settleNext = async (): Promise<void> => {
    if (settling) return
    settling = true
    try {
      while (queue.length) {
        const job = queue[0]
        const sungLine = sungDuring(job.from, job.to)
        const heardFrom = Math.max(bufferFrom, job.from - cfg.pad - (sungLine ? cfg.singingContext : cfg.context))
        const started = Date.now()
        let text = job.text
        try {
          const s = offline.createStream()
          s.acceptWaveform({ samples: audioBetween(heardFrom, job.to), sampleRate: RATE })
          await offline.decodeAsync(s)
          const result = offline.getResult(s)
          let read = wordsFrom(result, job.from - cfg.pad - heardFrom)
          const firstAt = (result.timestamps as number[] | undefined)?.[0]
          if (read && previous && firstAt !== undefined && firstAt < job.from - heardFrom + 0.1) read = withoutRepeat(previous, read)
          if (read) text = read
        } catch (err) {
          post({ type: 'error', message: `settling failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
        }
        queue.shift()
        previous = text
        post({ type: 'settled', seq: job.seq, text, from: job.from, to: job.to, ms: Date.now() - started, sung: sungLine })
      }
    } finally {
      settling = false
    }
    if (finishing && !queue.length) post({ type: 'finished' })
  }

  /*
   * A stretch the streaming model heard nothing in is read anyway.
   *
   * Nemotron is quiet over singing — over a clean lead vocal it left 29% of
   * seven-second windows empty — and Parakeet only ever read what Nemotron had
   * closed, so the lyrics were lost with it: 45% of the caption words against
   * whisper's 57.5%. It closes an empty stretch by itself after 2.4 seconds of
   * hearing nothing, so that stretch goes to Parakeet too: 60.4%, and no window
   * empty. Over real silence Parakeet says nothing, and it costs a fraction of
   * a second to find that out.
   */
  const close = (text: string): void => {
    if (text || fed - lineFrom >= SILENT_READ_MIN_SECONDS) {
      post({ type: 'closed', seq, text, from: lineFrom, to: fed })
      queue.push({ seq, text, from: lineFrom, to: fed })
      seq += 1
      void settleNext()
    }
    lineFrom = fed
    last = ''
  }

  const decode = (): void => {
    while (online.isReady(stream)) online.decode(stream)
    const text = String(online.getResult(stream).text ?? '').trim()
    if (text && text !== last) {
      post({ type: 'partial', seq, text, from: lineFrom, to: fed })
      last = text
    }
    if (online.isEndpoint(stream)) {
      close(text)
      online.reset(stream)
    }
  }

  port?.on('message', (m: { type: string; samples?: Float32Array; from?: number }) => {
    try {
      if (m.type === 'sung' && m.from !== undefined) {
        // Stretches over before the audio kept are no use to settling any more.
        sung = [...sung.filter((s) => s.to > bufferFrom), { from: m.from, to: Infinity }]
      } else if (m.type === 'spoken' && m.from !== undefined) {
        const open = sung[sung.length - 1]
        if (open && open.to === Infinity) open.to = m.from
      } else if (m.type === 'audio' && m.samples) {
        /*
         * Behind at a stop — a slow computer, or a replay faster than life —
         * this thread can have minutes of audio queued in front of the stop.
         * Each piece takes about a third of its length to read, so the stop
         * would wait on all of it; with `skip` set they go by unread in moments.
         */
        if (cfg.skip && Atomics.load(cfg.skip, 0) === 1) return
        stream.acceptWaveform({ samples: m.samples, sampleRate: RATE })
        chunks.push(m.samples)
        fed += m.samples.length / RATE
        // Keep what settling can still ask for, and no more.
        while (chunks.length > 1 && fed - bufferFrom - chunks[0].length / RATE > KEEP_SECONDS) {
          bufferFrom += chunks[0].length / RATE
          chunks = chunks.slice(1)
        }
        decode()
      } else if (m.type === 'finish') {
        finishing = true
        stream.inputFinished()
        while (online.isReady(stream)) online.decode(stream)
        close(String(online.getResult(stream).text ?? '').trim())
        stream = online.createStream()
        if (!queue.length && !settling) post({ type: 'finished' })
      } else if (m.type === 'abandon') {
        /*
         * Stopping, with settling behind: the sentences not yet started are
         * given up, and the one being read is let finish — its read runs on a
         * native thread, and ending this thread under it aborted the whole
         * app (0xc0000409, at Stop after a long service). settleNext posts
         * 'finished' once that read is back.
         */
        finishing = true
        if (settling) queue.splice(1)
        else {
          queue.length = 0
          post({ type: 'finished' })
        }
      }
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: false })
    }
  })
  post({ type: 'ready', loadMs: Date.now() - t0 })
}

// Only when the driver started this thread: a test that imports wordsFrom runs in a worker too.
if (port && cfg && typeof cfg.addonDir === 'string') {
  main().catch((err) => post({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: true }))
}
