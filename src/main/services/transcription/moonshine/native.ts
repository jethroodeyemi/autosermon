/**
 * Moonshine's C API, bound straight into the main process. No Python.
 *
 * Moonshine ships as a native library (moonshine.dll beside its own build of
 * onnxruntime) with a Python package wrapped round it in ctypes. The app
 * skips the wrapper: koffi binds the same twelve calls, so a church machine
 * needs no Python runtime, no compiler and no post-install step.
 *
 * This mirrors moonshine_voice/moonshine_api.py, which mirrors
 * core/moonshine-c-api.h. Two things about that API are easy to get wrong and
 * both are load-bearing here: a handle is an int32 rather than a pointer, and
 * a call that hands back a handle returns the NEGATIVE ERROR CODE in the same
 * int32 — so failure is `< 0`, never `!= 0`.
 */
import koffi, { type LibraryHandle, type TypeObject } from 'koffi'
import path from 'node:path'
import { log } from '../../../log'

/** koffi does not export the type of a bound function; this is it. */
type Bound = ReturnType<LibraryHandle['func']>

/** The header the app is written against; the library refuses a mismatch. */
const HEADER_VERSION = 30000

/** Model architectures, as the library numbers them. */
export const ARCH = {
  tiny: 0,
  base: 1,
  'tiny-streaming': 2,
  'base-streaming': 3,
  'small-streaming': 4,
  'medium-streaming': 5
} as const

export type ArchName = keyof typeof ARCH

/* --------------------------------------------------------------- structs */

const MoonshineOption = koffi.struct('moonshine_option_t', {
  name: 'const char *',
  value: 'const char *'
})

const TranscriptWord = koffi.struct('transcript_word_t', {
  text: 'str',
  start: 'float',
  end: 'float',
  confidence: 'float'
})

const SpeakerSpan = koffi.struct('speaker_span_t', {
  start_time: 'float',
  duration: 'float',
  speaker_id: 'uint64',
  speaker_index: 'uint32',
  start_char: 'uint64',
  end_char: 'uint64'
})

const TranscriptLine = koffi.struct('transcript_line_t', {
  text: 'str',
  audio_data: 'float *',
  audio_data_count: 'size_t',
  start_time: 'float',
  duration: 'float',
  /*
   * The line id is a uint64, and koffi hands one back as a double: past 2^53
   * every id decodes to the same number, so every line looks like the same
   * line. Read as two halves and kept as a string.
   */
  id_lo: 'uint32',
  id_hi: 'uint32',
  is_complete: 'int8',
  is_updated: 'int8',
  is_new: 'int8',
  has_text_changed: 'int8',
  have_speakers_changed: 'int8',
  speaker_spans: koffi.pointer(SpeakerSpan),
  speaker_span_count: 'uint64',
  last_transcription_latency_ms: 'uint32',
  words: koffi.pointer(TranscriptWord),
  word_count: 'uint64'
})

const Transcript = koffi.struct('transcript_t', {
  lines: koffi.pointer(TranscriptLine),
  line_count: 'uint64'
})

/**
 * A wrong struct stride does not throw, it reads somebody else's memory. The
 * Python bindings check these sizes on import for the same reason.
 */
const checkAbi = (): void => {
  const want: Array<[string, TypeObject, number]> = [
    ['transcript_word_t', TranscriptWord, 24],
    ['speaker_span_t', SpeakerSpan, 40],
    ['transcript_line_t', TranscriptLine, 88],
    ['transcript_t', Transcript, 16]
  ]
  for (const [name, type, size] of want) {
    const got = koffi.sizeof(type)
    if (got !== size) throw new Error(`Moonshine ABI drift: ${name} is ${got} bytes, expected ${size}`)
  }
}

/* ------------------------------------------------------------- the library */

interface Calls {
  get_version: Bound
  error_to_string: Bound
  free_buffer: Bound
  load_transcriber_from_files: Bound
  free_transcriber: Bound
  set_keyterms: Bound
  set_context: Bound
  create_stream: Bound
  free_stream: Bound
  start_stream: Bound
  stop_stream: Bound
  add_audio: Bound
  transcribe_stream: Bound
}

let calls: Calls | null = null

/** Loads the engine out of `dir`. Safe to call again; it loads once. */
export const load = (dir: string): Calls => {
  if (calls) return calls
  checkAbi()
  /*
   * The bundled onnxruntime first, by full path.
   *
   * Windows 11 ships its own C:\Windows\System32\onnxruntime.dll (1.17, for
   * Windows ML). moonshine.dll imports onnxruntime by bare name, so without
   * this the loader satisfies it from System32 and the model load dies with
   * "The requested API version [23] is not available". Loading the right one
   * first puts it in the process, and the import binds to it by name.
   */
  koffi.load(path.join(dir, process.platform === 'win32' ? 'onnxruntime.dll' : 'libonnxruntime.so'))
  const lib = koffi.load(path.join(dir, process.platform === 'win32' ? 'moonshine.dll' : 'libmoonshine.so'))

  calls = {
    get_version: lib.func('int32 moonshine_get_version()'),
    error_to_string: lib.func('const char *moonshine_error_to_string(int32 error)'),
    free_buffer: lib.func('void moonshine_free_buffer(void *buf)'),
    load_transcriber_from_files: lib.func(
      'int32 moonshine_load_transcriber_from_files(const char *model_path, uint32 arch, moonshine_option_t *opts, uint64 n, int32 header_version)'
    ),
    free_transcriber: lib.func('void moonshine_free_transcriber(int32 t)'),
    set_keyterms: lib.func('int32 moonshine_transcriber_set_keyterms(int32 t, const char *csv)'),
    set_context: lib.func('int32 moonshine_transcriber_set_context(int32 t, const char *text, int32 max_terms)'),
    create_stream: lib.func('int32 moonshine_create_stream(int32 t, uint32 flags)'),
    free_stream: lib.func('int32 moonshine_free_stream(int32 t, int32 s)'),
    start_stream: lib.func('int32 moonshine_start_stream(int32 t, int32 s)'),
    stop_stream: lib.func('int32 moonshine_stop_stream(int32 t, int32 s)'),
    add_audio: lib.func(
      'int32 moonshine_transcribe_add_audio_to_stream(int32 t, int32 s, float *audio, uint64 count, int32 rate, uint32 flags)'
    ),
    transcribe_stream: lib.func('int32 moonshine_transcribe_stream(int32 t, int32 s, uint32 flags, _Out_ transcript_t **out)')
  }
  log.info(`moonshine: engine ${calls.get_version()} loaded from ${dir}`)
  return calls
}

export const loaded = (): boolean => calls !== null

const errText = (code: number): string => {
  try {
    return (calls?.error_to_string(code) as string) || `error ${code}`
  } catch {
    return `error ${code}`
  }
}

const check = (code: number, what: string): number => {
  if (code < 0) throw new Error(`moonshine ${what}: ${errText(code)} (${code})`)
  return code
}

/** One line of the running transcript, as the library reports it. */
export interface MoonshineLine {
  id: string
  text: string
  /** Seconds into the stream, and how long the line's audio lasts. */
  startTime: number
  duration: number
  isComplete: boolean
  hasTextChanged: boolean
  latencyMs: number
}

const readTranscript = (ptr: unknown, from: number): { lines: MoonshineLine[]; count: number } => {
  if (!ptr) return { lines: [], count: 0 }
  const t = koffi.decode(ptr, Transcript) as { lines: unknown; line_count: number | bigint }
  const count = Number(t.line_count)
  if (!count) return { lines: [], count: 0 }
  /*
   * Only the lines that can still change.
   *
   * A pass returns the WHOLE session, and the API guarantees lines are only
   * appended and that a completed line never changes again. Decoding every
   * line every pass costs 0.8 ms and rises with the service; decoding from
   * the last known line costs 0.05 ms and stays there.
   */
  const first = Math.max(0, Math.min(from, count - 1))
  const raw = koffi.decode(t.lines, first * koffi.sizeof(TranscriptLine), TranscriptLine, count - first) as Array<{
    text: string
    start_time: number
    duration: number
    id_lo: number
    id_hi: number
    is_complete: number
    has_text_changed: number
    last_transcription_latency_ms: number
  }>
  return {
    count,
    lines: raw.map((l) => ({
      id: `${l.id_hi >>> 0}:${l.id_lo >>> 0}`,
      text: l.text || '',
      startTime: l.start_time,
      duration: l.duration,
      isComplete: Boolean(l.is_complete),
      hasTextChanged: Boolean(l.has_text_changed),
      latencyMs: l.last_transcription_latency_ms
    }))
  }
}

/* ------------------------------------------------------------- the objects */

export class Transcriber {
  private handle: number | null

  constructor(modelDir: string, arch: ArchName, options?: Record<string, string>) {
    const entries = Object.entries(options ?? {})
    const opts = entries.length ? entries.map(([name, value]) => ({ name, value: String(value) })) : null
    const fn = calls
    if (!fn) throw new Error('moonshine: the engine has not been loaded')
    this.handle = check(
      fn.load_transcriber_from_files(modelDir, ARCH[arch], opts, entries.length, HEADER_VERSION) as number,
      'load_transcriber_from_files'
    )
  }

  /**
   * Words this church says that the model would otherwise guess at: the books
   * of the bible, this morning's song titles, the names of its own people.
   * Streaming architectures only, and it may be set again mid-service.
   */
  setKeyterms(terms: string[]): void {
    if (!calls || this.handle === null) return
    check(calls.set_keyterms(this.handle, terms.length ? terms.join(',') : null) as number, 'set_keyterms')
  }

  stream(): Stream {
    if (!calls || this.handle === null) throw new Error('moonshine: the transcriber is closed')
    return new Stream(this.handle)
  }

  close(): void {
    if (calls && this.handle !== null) calls.free_transcriber(this.handle)
    this.handle = null
  }
}

export class Stream {
  private handle: number | null
  /** How many lines the last pass reported, so the next decodes only the tail. */
  private seen = 0

  constructor(private readonly transcriber: number) {
    if (!calls) throw new Error('moonshine: the engine has not been loaded')
    this.handle = check(calls.create_stream(transcriber, 0) as number, 'create_stream')
    check(calls.start_stream(transcriber, this.handle) as number, 'start_stream')
  }

  /**
   * 16 kHz mono float audio. Cheap — about 0.03 ms for a 64 ms chunk — and
   * the header says it is safe to call from an audio callback, so it stays
   * on the main thread where the audio arrives.
   */
  addAudio(audio: Float32Array, rate = 16_000): void {
    if (!calls || this.handle === null) return
    check(calls.add_audio(this.transcriber, this.handle, audio, audio.length, rate, 0) as number, 'add_audio')
  }

  /**
   * One pass over everything pushed so far, off the main thread.
   *
   * Run synchronously this blocks for as long as the pass takes — measured at
   * 2.9 s over a twenty-second backlog — and in the main process that is the
   * window's audio not being delivered for as long. koffi's async form runs
   * it on a worker and the event loop keeps its ticks.
   */
  pass(): Promise<{ lines: MoonshineLine[]; count: number }> {
    const fn = calls
    if (!fn || this.handle === null) return Promise.resolve({ lines: [], count: 0 })
    return new Promise((resolve, reject) => {
      const out: unknown[] = [null]
      fn.transcribe_stream.async(this.transcriber, this.handle, 0, out, (err: Error | null, code: number) => {
        if (err) return reject(err)
        if (code < 0) return reject(new Error(`moonshine transcribe_stream: ${errText(code)}`))
        try {
          const read = readTranscript(out[0], this.seen ? this.seen - 1 : 0)
          this.seen = read.count
          resolve(read)
        } catch (decodeError) {
          reject(decodeError instanceof Error ? decodeError : new Error(String(decodeError)))
        }
      })
    })
  }

  /** Stops the stream and drains whatever audio was still in it. */
  async finish(): Promise<{ lines: MoonshineLine[]; count: number }> {
    if (!calls || this.handle === null) return { lines: [], count: 0 }
    calls.stop_stream(this.transcriber, this.handle)
    return this.pass()
  }

  close(): void {
    if (calls && this.handle !== null) calls.free_stream(this.transcriber, this.handle)
    this.handle = null
  }
}

/** PCM16, as the app carries audio, to the floats the library wants. */
export const toFloat32 = (pcm: Buffer): Float32Array => {
  const out = new Float32Array(Math.floor(pcm.length / 2))
  for (let i = 0; i < out.length; i += 1) out[i] = pcm.readInt16LE(i * 2) / 32768
  return out
}
