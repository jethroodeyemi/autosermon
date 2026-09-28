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
 *               | { type: 'vocals', from, samples } | { type: 'sung', from } | { type: 'spoken', from }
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
/**
 * How long a sentence sung waits for the separator to have done its voices,
 * before it is read from the room as before. The voices trail the room by the
 * lookahead, up to a hop, and a run of the model: about two seconds.
 */
const VOICES_WAIT_MS = 4000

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
}

export type WorkerOut =
  | { type: 'ready'; loadMs: number }
  | { type: 'partial'; seq: number; text: string; from: number; to: number }
  | { type: 'closed'; seq: number; text: string; from: number; to: number }
  | { type: 'settled'; seq: number; text: string; from: number; to: number; ms: number; sung: boolean; voices: boolean; waitMs: number }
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

/** Words of an offline result that start at or after `keepFrom` seconds into its audio. */
export const wordsFrom = (result: { text?: string; tokens?: string[]; timestamps?: number[] }, keepFrom: number): string => {
  const tokens = result.tokens ?? []
  const times = result.timestamps ?? []
  if (!tokens.length || tokens.length !== times.length) return (result.text ?? '').trim()
  const words: string[] = []
  let keeping = false
  tokens.forEach((token, i) => {
    if (token.startsWith(' ') || !words.length) {
      keeping = times[i] >= keepFrom
      if (keeping) words.push(token.trim())
    } else if (keeping && words.length) {
      words[words.length - 1] += token
    }
  })
  return words.join(' ').replace(/\s+/g, ' ').trim()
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

  /*
   * The voices the separator took from the band while the room sang: pieces in
   * order, `from` a sample index on this timeline. And the stretches it sang,
   * `to` open while it still is.
   */
  let voices: Array<{ from: number; samples: Float32Array }> = []
  const sung: Array<{ from: number; to: number }> = []
  const voicesEnd = (): number => {
    const v = voices[voices.length - 1]
    return v ? (v.from + v.samples.length) / RATE : 0
  }
  /** The voices for [from, to) seconds, when the separator has done all of it; null otherwise. */
  const voicesBetween = (from: number, to: number): Float32Array | null => {
    const a0 = Math.round(from * RATE)
    const out = new Float32Array(Math.max(0, Math.round(to * RATE) - a0))
    let covered = 0
    for (const v of voices) {
      const a = Math.max(a0, v.from)
      const b = Math.min(a0 + out.length, v.from + v.samples.length)
      if (b <= a) continue
      out.set(v.samples.subarray(a - v.from, b - v.from), a - a0)
      covered += b - a
    }
    return covered >= out.length ? out : null
  }
  const sungDuring = (from: number, to: number): boolean => sung.some((s) => s.from < to && s.to > from)
  /** Whether the separator is sending voices at all: a church may have singing without it. */
  let separating = false
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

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
        let fromVoices = false
        let waitMs = 0
        try {
          let samples = audioBetween(heardFrom, job.to)
          // Sung: read from the voices without the band, once the separator has done them.
          if (sungLine && separating) {
            while (voicesEnd() < job.to && Date.now() - started < VOICES_WAIT_MS && !finishing) await sleep(50)
            waitMs = Date.now() - started
            const separated = voicesBetween(heardFrom, job.to)
            if (separated) {
              samples = separated
              fromVoices = true
            }
          }
          const s = offline.createStream()
          s.acceptWaveform({ samples, sampleRate: RATE })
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
        post({ type: 'settled', seq: job.seq, text, from: job.from, to: job.to, ms: Date.now() - started, sung: sungLine, voices: fromVoices, waitMs })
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
      if (m.type === 'vocals' && m.samples && m.from !== undefined) {
        separating = true
        voices.push({ from: Math.round(m.from * RATE), samples: m.samples })
        // Kept as long as the room's own audio is, and no longer.
        const keepFrom = bufferFrom * RATE
        while (voices.length > 1 && voices[0]!.from + voices[0]!.samples.length < keepFrom) voices = voices.slice(1)
      } else if (m.type === 'sung' && m.from !== undefined) {
        sung.push({ from: m.from, to: Infinity })
      } else if (m.type === 'spoken' && m.from !== undefined) {
        const open = sung[sung.length - 1]
        if (open && open.to === Infinity) open.to = m.from
      } else if (m.type === 'audio' && m.samples) {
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
