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
 * inside one). It imports nothing but Node's own modules, and types: the addon
 * is required from the install directory the driver passes in, and any words it
 * needs come with the rest of what the driver passes (WorkerConfig.tell).
 *
 * Messages in:  { type: 'audio', samples: Float32Array } | { type: 'finish' }
 *               | { type: 'abandon' } | { type: 'sung', from } | { type: 'spoken', from }
 * Messages out: ready | partial | closed | settled | finished | error, and voice from the voice thread (VoiceWorkerConfig)
 * — see driver.ts for what each means to the transcript.
 */
import { parentPort, workerData } from 'node:worker_threads'
import path from 'node:path'
import type { LanguageWords } from '../../../../shared/words'

const RATE = 16000
/** Audio kept for the settling pass: a sentence at its longest, and the context before it. */
const KEEP_SECONDS = 90
/** Of the time while the room sings, the most the re-reads (`glimpse`) take; and the longest they wait. */
const GLIMPSE_DUTY = 0.6
const GLIMPSE_SLOWEST = 4
/** The shortest stretch heard as nothing that is still worth reading for words. */
const SILENT_READ_MIN_SECONDS = 1

export interface WorkerConfig {
  addonDir: string
  stream: { dir: string }
  /** Left out for a language the settling model does not read: the stream's words settle as they are. */
  settle?: { dir: string }
  /** What is spoken, for a stream that hears more than English. */
  language?: string
  /** The words that tell it from the settling model's other languages. */
  tell?: LanguageWords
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
  /** Each settled word with the second it began: the song follower places the room by them. */
  wordTimes?: boolean
  /**
   * While the room sings, the last `window` seconds read again every `every`
   * seconds, between sentences: see `glimpse` below.
   */
  glimpse?: { every: number; window: number }
  /**
   * Shared with the driver: 1 once a stop has stopped waiting for the audio
   * still queued here, which is then let go unread. A message would wait
   * behind all of it.
   */
  skip?: Int32Array
}

/**
 * The same file started a second time, to tell voices apart (driver.ts
 * startVoice): a speaker embedding of every two seconds of sound, from the
 * first, which the session model compares to hear a new voice take the
 * microphone. A thread of its own, so the words are never kept waiting on it.
 */
export interface VoiceWorkerConfig {
  addonDir: string
  voice: { model: string; threads: number }
  /**
   * And what an AudioSet tagger hears in the same two seconds (sound-tags.ts):
   * its model and labels file, and the labels whose probabilities to report.
   */
  tags?: { model: string; labels: string; names: readonly string[]; threads: number }
  skip?: Int32Array
}

export type WorkerOut =
  | { type: 'ready'; loadMs: number }
  /** quiet: seconds of audio heard since the newest word began (see DetectorHandle.onProvisionalLine). */
  | { type: 'partial'; seq: number; text: string; from: number; to: number; quiet?: number }
  | { type: 'closed'; seq: number; text: string; from: number; to: number }
  | {
      type: 'settled'
      seq: number
      text: string
      from: number
      to: number
      ms: number
      sung: boolean
      /** With `wordTimes`: each word and the second it began, on the audio's timeline. */
      words?: Array<[string, number]>
    }
  /** The newest seconds read again while the room sings: each word and the second it began, up to `to`. */
  | { type: 'glimpse'; to: number; ms: number; words: Array<[string, number]> }
  | { type: 'finished' }
  | { type: 'error'; message: string; fatal: boolean }
  /** Everything sent before the matching mark has been read: an offline pass keeps in step by it (tests/asr/engine-pass.mjs). */
  | { type: 'mark'; id: number }
  /** The voice thread: the speaker embedding of the two seconds from `from`. None for two seconds too quiet to tell. */
  | { type: 'voice'; from: number; e: Float32Array }
  /** The voice thread with a tagger: the probabilities of VoiceWorkerConfig.tags.names in the two seconds from `from`, quiet or not. */
  | { type: 'tags'; from: number; p: Float32Array }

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
  const words = timedWords(result, keepFrom)
  if (!words) return (result.text ?? '').trim()
  return words
    .map((w) => w.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The kept words of an offline result with the second each began in its audio; null without timestamps. */
export const timedWords = (
  result: { tokens?: string[]; timestamps?: number[] },
  keepFrom: number
): Array<{ text: string; first: number; last: number }> | null => {
  const tokens = result.tokens ?? []
  const times = result.timestamps ?? []
  if (!tokens.length || tokens.length !== times.length) return null
  const words: Array<{ text: string; first: number; last: number }> = []
  tokens.forEach((token, i) => {
    const word = words[words.length - 1]
    if (token.startsWith(' ') || !word) {
      words.push({ text: token.trim(), first: times[i], last: times[i] })
    } else {
      word.text += token
      word.last = times[i]
    }
  })
  return words.filter((w) => w.last >= keepFrom && w.text)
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
  const key = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, '')
  const last = key(before.trim().split(/\s+/).pop() ?? '')
  const words = text.trim().split(/\s+/)
  if (last && words.length > 1 && key(words[0]) === last) return words.slice(1).join(' ')
  return text.trim()
}

/**
 * The stream's words. Korean's come joined into one: the engine drops the
 * spaces, which are still there among the tokens.
 */
export const streamed = (result: { text?: string; tokens?: string[] }): string => {
  const text = String(result.text ?? '')
  const tokens = /\p{Script=Hangul}/u.test(text) ? (result.tokens ?? []).join('') : ''
  return (tokens.trim() ? tokens : text).replace(STRAY, '').replace(/\s+/g, ' ').trim()
}

/** Alphabets of no language offered here, which the multilingual stream now and then writes a run of over an unclear word. */
const STRAY = /[\p{Script=Thai}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}]+/gu

/** Letters of Ukrainian and Belarusian, which Russian does not have. */
const NOT_RUSSIAN = /[іїєґў]/iu

/**
 * Whether a reading is in letters `language` is not written in.
 *
 * The settling model takes the language of each stretch from its sound, and
 * of a short one wrongly: "Isus i-a răspuns" came back as "Исюся распунс" in
 * a Romanian sermon, and "Иисус отвечал" in Ukrainian in a Russian one. The
 * stream is told the language, so its words are the ones to keep then.
 */
export const inOtherLetters = (text: string, language: string): boolean =>
  language === 'ru'
    ? NOT_RUSSIAN.test(text) || (/\p{Script=Latin}/u.test(text) && !/\p{Script=Cyrillic}/u.test(text))
    : /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(text)

/** Letters with no accent to take off, as shared/words.ts writes them. */
const PLAIN: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l' }
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[ßæœøđł]/g, (c) => PLAIN[c]!)
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
/** Of the stream's words, the least that are the language's own when that is what was spoken: 0.12 to 0.4 in the worst twentieth of each sermon's lines. */
const SPOKEN_IN = 0.2

/**
 * Whether a reading is in the words of another language.
 *
 * The settling model puts some of what it hears into English: in a French
 * sermon one line in eleven came back as "We have the trésor in the vases of
 * terre, afin that…", over words the stream had right. Told by the words every
 * sentence of a language is full of. On 1,100 lines of nine sermons (26 Dec)
 * this let go of those nine, two of a Dutch and a Romanian one, and one
 * reading that was better than the stream's.
 *
 * Where the stream, told what the service is in, hears little of that
 * language either, another was spoken — an interpreter, a guest, a song — and
 * the reading is kept.
 */
export const inOtherWords = (read: string, heard: string, tell: LanguageWords): boolean => {
  const said = wordsOf(read)
  const before = wordsOf(heard)
  const own = (words: string[]): number => words.filter((w) => tell.own.includes(w)).length
  const other = Math.max(0, ...tell.others.map((list) => said.filter((w) => list.includes(w) && !before.includes(w)).length))
  if (!other) return false
  // "And" and "But" where the stream heard nothing: a breath, or a word of the language's own.
  if (!before.length) return said.length <= 3 && !own(said)
  if (own(before) < before.length * SPOKEN_IN) return false
  return other > own(said) / 4 && (other > 1 || !own(said))
}

/** How far back from where a sentence closed its pause is looked for, and how long a quiet makes one. */
const PAUSE_WITHIN = 1.8
const PAUSE_SECONDS = 0.16
const PAUSE_STEP = 0.02
/** Silence put before a stream's first words. At 0.5 s it still missed some; at 0 most sentences lost their first. */
const LEAD_SECONDS = 1
/** A phrase has ended once it has been quiet this long, and is worth reading from this length. */
const PHRASE_QUIET = 0.3
const PHRASE_MIN = 0.7
/** Quieter than this, against the loudest of the phrase, is a pause (in power: 20 dB). */
const PHRASE_DROP = 0.01
const PHRASE_MIN_POWER = 1e-5

/**
 * Seconds from the end of `audio` back to the pause a sentence closed on: the
 * latest place about as quiet as the quietest there is in its last moments.
 *
 * The multilingual stream says a sentence is over about a second after it is,
 * and by then a reader is into the next one. Cut there, one sentence ended on
 * the first words of the next ("...en todas maneras. Lo primero, si") and the
 * next had lost them.
 */
export const backToPause = (audio: Float32Array): number => {
  const step = Math.round(PAUSE_STEP * RATE)
  const span = Math.round(PAUSE_SECONDS / PAUSE_STEP)
  const start = Math.max(0, audio.length - Math.round(PAUSE_WITHIN * RATE))
  const power: number[] = []
  for (let at = start; at + step <= audio.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i += 1) sum += audio[i] * audio[i]
    power.push(sum / step)
  }
  if (power.length <= span) return 0
  const quiet: number[] = []
  for (let i = 0; i + span <= power.length; i += 1) quiet.push(Math.max(...power.slice(i, i + span)))
  const least = Math.min(...quiet)
  let best = quiet.length - 1
  while (best > 0 && quiet[best] > least * 2 + 1e-9) best -= 1
  // Silent to the end: the sentence closed in its pause, and is cut where it closed.
  if (best === quiet.length - 1) return 0
  return Math.max(0, (audio.length - start - (best + span / 2) * step) / RATE)
}

/** Whether `audio` is a phrase and the pause after it. */
export const phraseEnded = (audio: Float32Array): boolean => {
  const step = Math.round(0.05 * RATE)
  const tail = Math.round(PHRASE_QUIET * RATE)
  if (audio.length < tail + PHRASE_MIN * RATE) return false
  let loudest = 0
  let quietest = 0
  for (let at = audio.length % step; at + step <= audio.length; at += step) {
    let sum = 0
    for (let i = at; i < at + step; i += 1) sum += audio[i] * audio[i]
    const power = sum / step
    if (at >= audio.length - tail) quietest = Math.max(quietest, power)
    else loudest = Math.max(loudest, power)
  }
  return loudest >= PHRASE_MIN_POWER && quietest <= loudest * PHRASE_DROP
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
  const settle = cfg.settle
  const offline: Sherpa | null = settle && await sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      transducer: transducer(settle.dir),
      tokens: path.join(settle.dir, 'tokens.txt'),
      numThreads: cfg.settleThreads,
      provider: 'cpu',
      modelType: 'nemo_transducer'
    }
  })
  const listen = (): Sherpa => {
    const s = online.createStream()
    if (cfg.language) s.setOption('language', cfg.language)
    return s
  }
  let stream: Sherpa = listen()

  /* The audio kept for settling: `buffer` holds seconds [bufferFrom, fed). */
  let chunks: Float32Array[] = []
  let bufferFrom = 0
  let fed = 0
  let lineFrom = 0
  /** The second the stream's own times count from. */
  let streamFrom = 0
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
  /** `heard`: the stream's own words, where `text` may have phrases the settling model read (see readPhrase). */
  const queue: Array<{ seq: number; text: string; heard: string; from: number; to: number }> = []
  /** What the sentence before settled as, for a word heard twice across the pause. */
  let previous = ''
  let settling = false
  let finishing = false
  /** A glimpse read is under way: settling and glimpses share the offline model, one read at a time. */
  let glimpsing = false
  let lastGlimpseAt = -Infinity
  let glimpseEvery = cfg.glimpse?.every ?? 1
  const settleNext = async (): Promise<void> => {
    if (settling || glimpsing) return
    settling = true
    try {
      while (queue.length) {
        const job = queue[0]
        const sungLine = sungDuring(job.from, job.to)
        const pad = cfg.language ? Math.min(cfg.pad, PAUSE_SECONDS / 2) : cfg.pad
        const heardFrom = Math.max(bufferFrom, job.from - pad - (sungLine ? cfg.singingContext : cfg.context))
        const started = Date.now()
        // A song in another language is followed by its own words.
        const elsewhere = (words: string): boolean => cfg.tell !== undefined && !sungLine && inOtherWords(words, job.heard, cfg.tell)
        let text = elsewhere(job.text) ? job.heard : job.text
        let words: Array<[string, number]> | undefined
        if (offline) try {
          const s = offline.createStream()
          s.acceptWaveform({ samples: audioBetween(heardFrom, job.to), sampleRate: RATE })
          await offline.decodeAsync(s)
          const result = offline.getResult(s)
          let read = wordsFrom(result, job.from - pad - heardFrom)
          const firstAt = (result.timestamps as number[] | undefined)?.[0]
          if (read && previous && firstAt !== undefined && firstAt < job.from - heardFrom + 0.1) read = withoutRepeat(previous, read)
          const misread =
            (cfg.language !== undefined && inOtherLetters(read, cfg.language) && job.text !== '' && !inOtherLetters(job.text, cfg.language)) || elsewhere(read)
          if (read && !misread) text = read
          if (cfg.wordTimes && !misread) {
            const timed = timedWords(result, job.from - pad - heardFrom) ?? []
            // The repeat withoutRepeat dropped is dropped here too, so the words are the text's.
            const dropped = timed.length - (read ? read.split(/\s+/).length : 0)
            words = timed.slice(Math.max(0, dropped)).map((w) => [w.text, Math.round((heardFrom + w.first) * 100) / 100])
          }
        } catch (err) {
          post({ type: 'error', message: `settling failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
        }
        queue.shift()
        previous = text
        post({ type: 'settled', seq: job.seq, text, from: job.from, to: job.to, ms: Date.now() - started, sung: sungLine, ...(words ? { words } : {}) })
      }
    } finally {
      settling = false
    }
    if (finishing && !queue.length) post({ type: 'finished' })
  }

  /*
   * The newest seconds of singing, read again every second.
   *
   * A sung word reached the song follower a median 3.3 s after it was sung (29
   * Nov 2026 worship): the streaming model hears little of a choir, so the
   * words wait for a sentence to close, about 2.8 s in singing, and then for
   * its settling read. A song's lines last about as long, so the follower
   * learnt the room was on a slide's last line when the line was over. Read
   * again every second, the last four seconds give the same words a median
   * 1.8 s after they were sung, at about half a second of reading each.
   *
   * Only while the room sings, never ahead of a sentence waiting to settle,
   * and less often on a computer that cannot keep up: the next read waits until
   * reading has taken at most GLIMPSE_DUTY of the time, and never longer than
   * GLIMPSE_SLOWEST. A read that took more than half its interval used to double
   * it; on this laptop most reads take 0.5-0.9 s, so a service was read every 2-4
   * s, and on 8 services' songs (8 Dec 2026) the sung line was up 47% of the
   * time against 51% read every second. Read by the duty: 50%, with 58 slides up
   * on other words (66 every second, 55 doubling).
   */
  const glimpse = (): void => {
    const g = cfg.glimpse
    if (!g || !offline || glimpsing || settling || queue.length || finishing) return
    if (fed - lastGlimpseAt < glimpseEvery || !sungDuring(fed - 0.5, fed)) return
    lastGlimpseAt = fed
    glimpsing = true
    const to = fed
    const from = Math.max(bufferFrom, to - g.window)
    const started = Date.now()
    void (async () => {
      try {
        const s = offline.createStream()
        s.acceptWaveform({ samples: audioBetween(from, to), sampleRate: RATE })
        await offline.decodeAsync(s)
        const words = (timedWords(offline.getResult(s), 0) ?? []).map((w): [string, number] => [w.text, Math.round((from + w.first) * 100) / 100])
        const ms = Date.now() - started
        glimpseEvery = Math.min(GLIMPSE_SLOWEST, Math.max(g.every, ms / 1000 / GLIMPSE_DUTY))
        post({ type: 'glimpse', to, ms, words })
      } catch (err) {
        post({ type: 'error', message: `re-reading failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
      } finally {
        glimpsing = false
        void settleNext()
      }
    })()
  }

  /*
   * In a language other than English, each phrase read by the settling model
   * in the pause after it, ahead of the sentence's own read.
   *
   * The multilingual stream misses what is said on its own: "Capítulo seis",
   * "Chapitre six" and the like came out as nothing at all, and those are the
   * words a verse is found by. Parakeet hears them, in a tenth of their length.
   * What it read stands in for the stream's words up to there, and the stream
   * carries on after it.
   */
  let phrases = ''
  let phrasesTo = 0
  const readPhrase = (): void => {
    if (!offline || !cfg.language || settling || glimpsing || queue.length || finishing) return
    const from = Math.max(phrasesTo, lineFrom)
    if (sungDuring(from, fed) || !phraseEnded(audioBetween(from, fed))) return
    glimpsing = true
    const line = seq
    const to = fed
    const streamedSince = wordsSince(online.getResult(stream), phrasesTo)
    void (async () => {
      try {
        const s = offline.createStream()
        s.acceptWaveform({ samples: audioBetween(from - PAUSE_SECONDS / 2, to), sampleRate: RATE })
        await offline.decodeAsync(s)
        const read = wordsFrom(offline.getResult(s), 0)
        if (line === seq && !inOtherLetters(read, cfg.language!) && !(cfg.tell && inOtherWords(read, streamedSince, cfg.tell))) {
          phrases = `${phrases} ${read}`.trim()
          phrasesTo = to
          heard()
        }
      } catch (err) {
        post({ type: 'error', message: `reading a phrase failed: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
      } finally {
        glimpsing = false
        void settleNext()
      }
    })()
  }
  /** The stream's words from `from` on. */
  const wordsSince = (result: { text?: string; tokens?: string[]; timestamps?: number[] }, from: number): string =>
    (timedWords(result, from - streamFrom) ?? [])
      .filter((w) => w.first >= from - streamFrom)
      .map((w) => w.text)
      .join(' ')
  /** The sentence so far: the phrases read, and the stream's words since. */
  const withPhrases = (result: { text?: string; tokens?: string[]; timestamps?: number[] }): string => {
    if (!phrases) return streamed(result)
    const text = wordsSince(result, phrasesTo)
    return text ? `${phrases} ${withoutRepeat(phrases, text)}` : phrases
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
  const close = (text: string, to = fed): void => {
    if (text || to - lineFrom >= SILENT_READ_MIN_SECONDS) {
      post({ type: 'closed', seq, text, from: lineFrom, to })
      queue.push({ seq, text, heard: streamed(online.getResult(stream)), from: lineFrom, to })
      seq += 1
      void settleNext()
    }
    lineFrom = to
    phrases = ''
    last = ''
  }

  /** The sentence so far, told when it has changed. */
  const heard = (): string => {
    const result = online.getResult(stream)
    const text = withPhrases(result)
    if (text && text !== last) {
      // The stream's word times count from its last reset.
      const times = (result.timestamps as number[] | undefined) ?? []
      const newest = times[times.length - 1]
      const quiet = newest === undefined ? undefined : Math.max(0, Math.round((fed - streamFrom - newest) * 100) / 100)
      post({ type: 'partial', seq, text, from: lineFrom, to: fed, quiet })
      last = text
    }
    return text
  }

  const decode = (): void => {
    while (online.isReady(stream)) online.decode(stream)
    const text = heard()
    if (online.isEndpoint(stream)) {
      if (!cfg.language) {
        close(text)
        online.reset(stream)
        streamFrom = fed
        return
      }
      // Cut at the pause, and what was said since it heard again as the start of the next sentence.
      const back = Math.min(backToPause(audioBetween(lineFrom, fed)), Math.max(0, fed - lineFrom - 0.5))
      close(text, fed - back)
      if (back) {
        stream = listen()
        // Behind a moment of silence: a stream that opens on a word misses it.
        stream.acceptWaveform({ samples: new Float32Array(LEAD_SECONDS * RATE), sampleRate: RATE })
        stream.acceptWaveform({ samples: audioBetween(lineFrom, fed), sampleRate: RATE })
        streamFrom = lineFrom - LEAD_SECONDS
      } else {
        online.reset(stream)
        streamFrom = fed
      }
    }
  }

  port?.on('message', (m: { type: string; samples?: Float32Array; from?: number; id?: number }) => {
    try {
      if (m.type === 'mark') {
        post({ type: 'mark', id: m.id ?? 0 })
      } else if (m.type === 'sung' && m.from !== undefined) {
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
        glimpse()
        readPhrase()
      } else if (m.type === 'finish') {
        finishing = true
        stream.inputFinished()
        while (online.isReady(stream)) online.decode(stream)
        close(withPhrases(online.getResult(stream)))
        stream = listen()
        // A read under way posts 'finished' itself once it is back (settleNext), whichever kind it is.
        if (!queue.length && !settling && !glimpsing) post({ type: 'finished' })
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
        else if (glimpsing) queue.length = 0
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

/** Two seconds a speaker embedding, from second 0, as the session study measured them (tests/asr/speaker-pass.mjs). */
const VOICE_BLOCK_SECONDS = 2
/** Quieter than this over the two seconds, there is nobody to tell apart. */
const VOICE_MIN_RMS = 0.003
/** Embeddings that failed in a row before the thread stops trying: the model is not usable here. */
const VOICE_MAX_FAILURES = 3

const voiceMain = (vc: VoiceWorkerConfig): void => {
  const t0 = Date.now()
  const sherpa: Sherpa = require(vc.addonDir)
  const extractor: Sherpa = new sherpa.SpeakerEmbeddingExtractor({ model: vc.voice.model, numThreads: vc.voice.threads, debug: 0, provider: 'cpu' })
  const size = VOICE_BLOCK_SECONDS * RATE
  const block = new Float32Array(size)
  let filled = 0
  let from = 0
  let failures = 0
  const embed = (): void => {
    if (failures >= VOICE_MAX_FAILURES) return
    let sq = 0
    for (let i = 0; i < size; i += 1) sq += block[i] * block[i]
    if (Math.sqrt(sq / size) < VOICE_MIN_RMS) return
    try {
      const s = extractor.createStream()
      s.acceptWaveform({ sampleRate: RATE, samples: block.slice() })
      s.inputFinished()
      const e = Float32Array.from(extractor.compute(s) as ArrayLike<number>)
      failures = 0
      port?.postMessage({ type: 'voice', from, e } satisfies WorkerOut, [e.buffer])
    } catch (err) {
      failures += 1
      post({ type: 'error', message: `voice: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
    }
  }
  /*
   * The tagger, when there is one: about 40 ms of one core for each two
   * seconds (CED-small, int8, this laptop), every block, a quiet one too
   * (its silence is something heard). Without it the voices go on alone.
   */
  const tags = vc.tags
  let tagger: Sherpa = null
  if (tags) {
    try {
      // topK past the 527 classes: every class comes back, by name.
      tagger = new sherpa.AudioTagging({ model: { ced: tags.model, numThreads: tags.threads, debug: 0, provider: 'cpu' }, labels: tags.labels, topK: 1000 })
    } catch (err) {
      post({ type: 'error', message: `tags: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
    }
  }
  let tagFailures = 0
  const tag = (): void => {
    if (!tags || !tagger || tagFailures >= VOICE_MAX_FAILURES) return
    try {
      const s = tagger.createStream()
      s.acceptWaveform({ sampleRate: RATE, samples: block.slice() })
      const heard = new Map((tagger.compute(s) as Array<{ name: string; prob: number }>).map((e) => [e.name, e.prob]))
      const p = Float32Array.from(tags.names, (name) => heard.get(name) ?? 0)
      tagFailures = 0
      port?.postMessage({ type: 'tags', from, p } satisfies WorkerOut, [p.buffer])
    } catch (err) {
      tagFailures += 1
      post({ type: 'error', message: `tags: ${err instanceof Error ? err.message : String(err)}`, fatal: false })
    }
  }
  port?.on('message', (m: { type: string; samples?: Float32Array; id?: number }) => {
    if (m.type === 'audio' && m.samples) {
      // Stopping: the audio still queued goes by unread.
      if (vc.skip && Atomics.load(vc.skip, 0) === 1) return
      let i = 0
      while (i < m.samples.length) {
        const n = Math.min(size - filled, m.samples.length - i)
        block.set(m.samples.subarray(i, i + n), filled)
        filled += n
        i += n
        if (filled === size) {
          embed()
          tag()
          from += VOICE_BLOCK_SECONDS
          filled = 0
        }
      }
    } else if (m.type === 'mark') post({ type: 'mark', id: m.id ?? 0 })
    // Each embedding is done before the next message is read, so there is never a read under way to wait for.
    else if (m.type === 'finish' || m.type === 'abandon') post({ type: 'finished' })
  })
  post({ type: 'ready', loadMs: Date.now() - t0 })
}

// Only when the driver started this thread: a test that imports wordsFrom runs in a worker too.
if (port && cfg && typeof cfg.addonDir === 'string') {
  const vc = workerData as Partial<VoiceWorkerConfig>
  if (vc.voice) {
    try {
      voiceMain(vc as VoiceWorkerConfig)
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: true })
    }
  } else main().catch((err) => post({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: true }))
}
