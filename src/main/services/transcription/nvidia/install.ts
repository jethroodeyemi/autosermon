/**
 * Putting NVIDIA's speech models on a church's computer, with no Python.
 *
 * Two pieces, fetched on demand beside the whisper models so an install that
 * never uses them never downloads them. The engine is sherpa-onnx, which
 * publishes a Node addon on npm with onnxruntime inside it: two tarballs,
 * pinned and checked against the sha512 npm publishes for them. The models
 * are NVIDIA's, exported for that engine and published a file at a time on
 * Hugging Face.
 *
 * What is installed is a pair, because that is what measured best: Nemotron
 * Speech Streaming puts words up as they are said and never takes them back,
 * and Parakeet TDT reads each finished sentence again, with the seconds before
 * it for context, for the text that settles. See driver.ts for the numbers.
 */
import { tr } from '../../../../shared/i18n'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'
import os from 'node:os'
import { gunzipSync } from 'fflate'
import { APP_STORE, bundled } from '../../../app-store'
import type { ServiceContext } from '../../../context'
import { log } from '../../../log'
import { INSTALL_MS, renameWhenFree } from '../../../rename'

/** Pinned: a binary distribution, and 1.13.8 is what was measured. */
const ENGINE_VERSION = '1.13.8'
interface Tarball {
  name: string
  url: string
  integrity: string
}
const tarball = (name: string, integrity: string): Tarball => ({
  name,
  url: `https://registry.npmjs.org/${name}/-/${name}-${ENGINE_VERSION}.tgz`,
  integrity
})

/** The addon's JavaScript, the same everywhere. */
const ADDON = tarball(
  'sherpa-onnx-node',
  'sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag=='
)

/**
 * The compiled half, one package per platform and chip, with onnxruntime
 * beside the addon. The addon looks for it in the folder next to its own
 * (`../sherpa-onnx-<platform>-<arch>`, "win" for Windows), which is where
 * these are unpacked, and each library finds the others in its own folder.
 */
interface Native {
  package: Tarball
  /** The onnxruntime library the addon loads, to tell an install from a half-install. */
  runtime: string
  /**
   * The oldest Darwin kernel the addon loads on, read from its Mach-O header:
   * sherpa-onnx.node is built for macOS 14 on Apple silicon (Darwin 23) and
   * macOS 15 on Intel (Darwin 24), though Electron itself runs from macOS 11.
   */
  minDarwin?: number
}
const NATIVE: Record<string, Native> = {
  'win32-x64': {
    package: tarball(
      'sherpa-onnx-win-x64',
      'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g=='
    ),
    runtime: 'onnxruntime.dll'
  },
  'linux-x64': {
    package: tarball(
      'sherpa-onnx-linux-x64',
      'sha512-6plnhjagsSeTntCgnlag86hWbs/uZE9Crms1LgOb68/1nKsIQjMd+WG519m+aPwT6TrsBOiEMzrx41t8sL5L5g=='
    ),
    runtime: 'libonnxruntime.so'
  },
  'linux-arm64': {
    package: tarball(
      'sherpa-onnx-linux-arm64',
      'sha512-Tlg7a70b/Wge3OF8IgTHF9jhSVCsLyKQKhwc4BsJ5A+dL/SrFtGBjzuHp4XeLhiiOT7afCxX5PdSn/D4c8Lnuw=='
    ),
    runtime: 'libonnxruntime.so'
  },
  'darwin-arm64': {
    package: tarball(
      'sherpa-onnx-darwin-arm64',
      'sha512-FPNgJMgnWVl/KhRTIhG3KL3A4Om63Rn4YKXc9/uHY7SzLcvqLJLc/h7UBWJwduXvv7K18t5NpxHR6XgXn4sjWw=='
    ),
    runtime: 'libonnxruntime.dylib',
    minDarwin: 23
  },
  'darwin-x64': {
    package: tarball(
      'sherpa-onnx-darwin-x64',
      'sha512-7BLRpjM6w4f9W46/nmkmq8lEKUayhebvcpslCVQ+6QN2uReYlZEMDZlSpXMjme+hUFrPfRz8P3UNq8ep/4d19g=='
    ),
    runtime: 'libonnxruntime.dylib',
    minDarwin: 24
  }
}

/**
 * This computer's compiled half, or null where sherpa-onnx publishes none or
 * the system is older than the addon was built for. On an older Mac it would
 * download and then fail to load, so the whisper models are offered instead.
 */
export const nativeFor = (
  platform: string = process.platform,
  arch: string = process.arch,
  /** The kernel release to check against, which is only known for this computer. */
  release: string | null = platform === process.platform ? os.release() : null
): Native | null => {
  const native = NATIVE[`${platform}-${arch}`] ?? null
  if (native?.minDarwin && release !== null && Number.parseInt(release, 10) < native.minDarwin) return null
  return native
}

/** Both tarballs for this computer, and the files it cannot run without. */
const engineFor = (native: Native): { tarballs: Tarball[]; files: string[] } => ({
  tarballs: [ADDON, native.package],
  files: [
    `${ADDON.name}/sherpa-onnx.js`,
    `${native.package.name}/sherpa-onnx.node`,
    `${native.package.name}/${native.runtime}`
  ]
})

/** One exported model: where it is published and exactly what it holds. */
export interface NvidiaComponent {
  /** Directory under models/nvidia, and the name the export was published under. */
  dir: string
  repo: string
  /**
   * The commit its files are fetched from, never `main`, which moves: on
   * 7 Nov 2026 the Parakeet export was published again with an encoder of
   * 652,282,309 bytes, not the 652,184,296 measured here, and from then every
   * new install of the pair stopped at "The download was incomplete".
   */
  rev: string
  files: Array<[string, number]>
}

/** Where one of a component's files is fetched from: its pinned commit. */
export const componentUrl = (c: NvidiaComponent, name: string): string => `https://huggingface.co/${c.repo}/resolve/${c.rev}/${name}`

export const NEMOTRON_560: NvidiaComponent = {
  dir: 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25',
  repo: 'csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25',
  rev: '52056fdc070914a48dcd68b31b44d6a6f5b85902',
  files: [
    ['encoder.int8.onnx', 652_916_849],
    ['decoder.int8.onnx', 7_257_753],
    ['joiner.int8.onnx', 1_735_862],
    ['tokens.txt', 8_952]
  ]
}
/**
 * The same model exported for 160 ms chunks: the decoder, joiner and tokens
 * are the 560 ms export's own files, and the encoder is another of the same size.
 */
export const NEMOTRON_160: NvidiaComponent = {
  dir: 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-160ms-int8-2026-04-25',
  repo: 'csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-160ms-int8-2026-04-25',
  rev: '237e551abd7a411ef92d3595454d9f6ab5fe7d6c',
  files: [
    ['encoder.int8.onnx', 652_916_849],
    ['decoder.int8.onnx', 7_257_753],
    ['joiner.int8.onnx', 1_735_862],
    ['tokens.txt', 8_952]
  ]
}
export const PARAKEET_V2: NvidiaComponent = {
  dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8',
  repo: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8',
  // 16 Aug 2025: the export measured and shipped; the one of 7 Nov 2026 is another file (see `rev`).
  rev: '1ab9323565ddb038682214b292f588070a538ce2',
  files: [
    ['encoder.int8.onnx', 652_184_296],
    ['decoder.int8.onnx', 7_257_753],
    ['joiner.int8.onnx', 1_739_080],
    ['tokens.txt', 9_384]
  ]
}

/**
 * Nemotron 3.5: the same streaming model trained on forty languages, told
 * which one it is hearing (WorkerConfig.language).
 *
 * On readings of Spanish, Portuguese and French Bibles it was nearly word
 * perfect at 0.36 of real time on two threads (25 Dec 2026).
 */
export const NEMOTRON_35: NvidiaComponent = {
  dir: 'sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11',
  repo: 'csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11',
  rev: 'ab43d895f5985b1bbab8b6eac8607fcdc05343f3',
  files: [
    ['encoder.int8.onnx', 657_601_403],
    ['decoder.int8.onnx', 14_978_075],
    ['joiner.int8.onnx', 9_504_438],
    ['tokens.txt', 131_440]
  ]
}
/** Parakeet for the twenty-five languages of Europe. */
export const PARAKEET_V3: NvidiaComponent = {
  dir: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  repo: 'csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  rev: '1b9656b62082e659d631466eedad15e7fa75b2e0',
  files: [
    ['encoder.int8.onnx', 653_312_901],
    ['decoder.int8.onnx', 11_845_274],
    ['joiner.int8.onnx', 6_355_277],
    ['tokens.txt', 93_939]
  ]
}

/**
 * Who is at the microphone: a speaker-verification model (3D-Speaker's CAM++,
 * 512 numbers for each two seconds), from which the session model hears a new
 * voice take over (session-model.ts). Fetched with the speech models; an
 * install from before it fetches it by itself when the engine starts
 * (ensureSpeakerModel), and until then the engine runs without it.
 */
export const SPEAKER: NvidiaComponent = {
  dir: 'speaker-embedding-models',
  repo: 'csukuangfj/speaker-embedding-models',
  rev: '7829dca2f727a909e19d85983779c16db91a8f98',
  files: [['3dspeaker_speech_campplus_sv_en_voxceleb_16k.onnx', 29_596_979]]
}

/**
 * What the room sounds like: an AudioSet tagger (CED-small in int8), whose
 * speech, singing and music in each two seconds the session model reads
 * (sound-tags.ts). Fetched with the speech models; an install from before it
 * fetches it by itself when the engine starts (ensureTaggerModel), and until
 * then the engine runs without it.
 */
export const TAGGER: NvidiaComponent = {
  dir: 'sherpa-onnx-ced-small-audio-tagging-2024-04-19',
  repo: 'k2-fsa/sherpa-onnx-ced-small-audio-tagging-2024-04-19',
  rev: 'afbf166bdf847d68f2adfe0c358be20d704c2289',
  files: [
    ['model.int8.onnx', 22_626_947],
    ['class_labels_indices.csv', 14_675]
  ]
}

export interface NvidiaModelDef {
  id: string
  name: string
  tag: string
  /** The streaming model that puts the words up. */
  stream: NvidiaComponent
  /** Seconds of audio each chunk of the streaming model covers. */
  chunkSeconds: number
  /** The offline model that reads each finished sentence again. */
  settle: NvidiaComponent
  /** The languages the stream hears. */
  languages: readonly string[]
  /** Those of them the settling model reads; in the others the stream's own words settle. */
  settles: readonly string[]
  /** Threads the streaming model reads with. */
  threads: number
  /**
   * The fewest processor threads (os.cpus().length) on which the stream keeps
   * up with a service and leaves the rest of the booth its share; on fewer,
   * Settings says the model needs a faster computer.
   */
  minThreads: number
}

/**
 * The pairings. The two for English, measured on this church's recordings (see driver.ts).
 *
 * The 560 ms stream is the default: words a median 0.45 s after they are
 * said, on about a core.
 *
 * The 160 ms stream is the same model reading a third as much audio at a
 * time, offered for strong computers. Its words reach the transcript a fifth
 * of a second sooner (five services' named references, 12 Dec), and so do
 * the verses on the screens: played through the app in real time (13 Dec,
 * spec 74 VERSE_LOG on three stretches of s01 and s12), a median 0.1 to 0.2
 * s sooner, as many found and no more wrong, though once it heard James 1:22
 * as 1:12. (42% of those references heard within a second, against 7%, was
 * the same fifth of a second across a threshold.) It costs about two and a
 * half times the processor, so it reads on more threads, and another 660 MB.
 */
export const NVIDIA_MODELS: NvidiaModelDef[] = [
  {
    id: 'nvidia-nemotron-parakeet',
    name: 'NVIDIA Nemotron + Parakeet',
    tag: 'fast, accurate',
    stream: NEMOTRON_560,
    chunkSeconds: 0.56,
    settle: PARAKEET_V2,
    languages: ['en'],
    settles: ['en'],
    threads: 2,
    minThreads: 4
  },
  {
    id: 'nvidia-nemotron-parakeet-160',
    name: 'NVIDIA Nemotron 160 ms + Parakeet',
    tag: 'fastest',
    stream: NEMOTRON_160,
    chunkSeconds: 0.16,
    settle: PARAKEET_V2,
    languages: ['en'],
    settles: ['en'],
    threads: 4,
    minThreads: 12
  },
  {
    id: 'nvidia-nemotron-multilingual',
    name: 'NVIDIA Nemotron 3.5 + Parakeet',
    tag: 'multilingual',
    stream: NEMOTRON_35,
    chunkSeconds: 0.56,
    settle: PARAKEET_V3,
    languages: [
      'en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ro', 'ru', 'uk', 'ko', 'zh', 'ja', 'vi', 'ar', 'hi', 'he', 'cs', 'da',
      'no', 'sv', 'th', 'tr', 'bg', 'el', 'et', 'fi', 'hr', 'hu', 'lt', 'lv', 'sk', 'mt', 'sl'
    ],
    settles: [
      'en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ro', 'ru', 'uk', 'cs', 'da', 'sv', 'bg', 'el', 'et', 'fi', 'hr', 'hu',
      'lt', 'lv', 'sk', 'mt', 'sl'
    ],
    threads: 2,
    minThreads: 4
  }
]

/** The app's default speech model. */
export const NVIDIA_DEFAULT = 'nvidia-nemotron-parakeet'
/** And for a service in another language. */
export const NVIDIA_MULTILINGUAL = 'nvidia-nemotron-multilingual'

/** Whether a pair hears a language, by its two-letter code. */
export const nvidiaHears = (id: string, language: string): boolean => nvidiaModel(id)?.languages.includes(language) ?? false

/**
 * Whether this computer can carry a pair (the default unless named): both
 * models in memory are about 1.4 GB, and the default's two threads each keep
 * up at 0.3 of real time on a 2019 six-core laptop. Below this, or where
 * sherpa-onnx publishes no engine for the computer, the whisper models are
 * recommended.
 */
export const fitsNvidia = (def: NvidiaModelDef | undefined = nvidiaModel(NVIDIA_DEFAULT)): boolean =>
  nativeFor() !== null && os.totalmem() >= 6 * 1024 ** 3 && os.cpus().length >= (def?.minThreads ?? 4)

export const isNvidia = (id: string): boolean => id.startsWith('nvidia-')
export const nvidiaModel = (id: string): NvidiaModelDef | undefined => NVIDIA_MODELS.find((m) => m.id === id)

export const nvidiaRoot = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'nvidia')
export const engineDir = (ctx: ServiceContext): string => (APP_STORE ? bundled('engine') : path.join(nvidiaRoot(ctx), 'engine'))
export const componentDir = (ctx: ServiceContext, c: NvidiaComponent): string => path.join(nvidiaRoot(ctx), c.dir)
/** Where the addon's JavaScript half is, for `require`. */
export const addonDir = (ctx: ServiceContext): string => path.join(engineDir(ctx), 'sherpa-onnx-node')

const componentBytes = (c: NvidiaComponent): number => c.files.reduce((sum, [, size]) => sum + size, 0)
/** Both halves, the speaker model and the tagger; a pair shares the settling model, which is only fetched once. */
export const modelBytes = (def: NvidiaModelDef): number =>
  componentBytes(def.stream) + componentBytes(def.settle) + componentBytes(SPEAKER) + componentBytes(TAGGER)

const sizeOf = async (file: string): Promise<number> => {
  try {
    const stat = await fs.stat(file)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

export const engineInstalled = async (ctx: ServiceContext): Promise<boolean> => {
  const native = nativeFor()
  if (!native) return false
  for (const file of engineFor(native).files) {
    if ((await sizeOf(path.join(engineDir(ctx), file))) <= 0) return false
  }
  return true
}

/** Exact sizes: every file here was measured at the size it is listed with. */
const componentInstalled = async (ctx: ServiceContext, c: NvidiaComponent): Promise<boolean> => {
  for (const [name, size] of c.files) {
    if ((await sizeOf(path.join(componentDir(ctx, c), name))) !== size) return false
  }
  return true
}

export const modelInstalled = async (ctx: ServiceContext, def: NvidiaModelDef): Promise<boolean> =>
  (await componentInstalled(ctx, def.stream)) && (await componentInstalled(ctx, def.settle))

export const speakerModelFile = (ctx: ServiceContext): string => path.join(componentDir(ctx, SPEAKER), SPEAKER.files[0][0])
export const speakerInstalled = (ctx: ServiceContext): Promise<boolean> => componentInstalled(ctx, SPEAKER)
/** The tagger's model and its labels file. */
export const taggerFiles = (ctx: ServiceContext): { model: string; labels: string } => ({
  model: path.join(componentDir(ctx, TAGGER), TAGGER.files[0][0]),
  labels: path.join(componentDir(ctx, TAGGER), TAGGER.files[1][0])
})
export const taggerInstalled = (ctx: ServiceContext): Promise<boolean> => componentInstalled(ctx, TAGGER)

/**
 * How an install reports itself when something other than toasts shows it.
 *
 * The automatic install for a new user (auto-model.ts) draws one bar for the
 * whole download, so it needs the bytes as they arrive, and a toast for every
 * quarter of every one of ten files would bury the screen it is drawn on.
 */
export interface InstallProgress {
  /** Bytes as they arrive; a file already on disk is counted once, whole. */
  onBytes?: (bytes: number) => void
  /** No toasts: the caller says what is happening. */
  quiet?: boolean
}

/** Roughly what the engine's two tarballs weigh together, for a progress bar before their sizes are known. */
export const ENGINE_BYTES = 20_000_000

const fetchTo = async (
  ctx: ServiceContext,
  what: { label: string; url: string; bytes: number },
  dest: string,
  progress: InstallProgress = {}
): Promise<void> => {
  const part = `${dest}.part`
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const res = await fetch(what.url)
  if (!res.ok || !res.body) throw new Error(tr('Could not download {name}. Check the internet connection.', { name: what.label }))
  const total = Number(res.headers.get('content-length') ?? 0) || what.bytes
  const out = createWriteStream(part)
  const reader = res.body.getReader()
  let seen = 0
  let said = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      seen += chunk.length
      if (!out.write(chunk)) await once(out, 'drain')
      progress.onBytes?.(chunk.length)
      if (progress.quiet) continue
      const pct = Math.floor((seen / total) * 100)
      if (pct >= said + 25 && pct < 100) {
        said = pct - (pct % 25)
        ctx.toast('info', `${what.label}: ${said}%`)
      }
    }
    out.end()
    await once(out, 'finish')
    await renameWhenFree(part, dest, INSTALL_MS)
  } catch (err) {
    out.destroy()
    await fs.rm(part, { force: true }).catch(() => undefined)
    throw err
  }
}

/**
 * The files in an npm tarball, which is a gzipped ustar archive whose entries
 * all sit under "package/". Only regular files are kept; npm publishes nothing
 * else.
 */
export const untar = (gz: Uint8Array): Map<string, Uint8Array> => {
  const tar = gunzipSync(gz)
  const files = new Map<string, Uint8Array>()
  const text = (from: number, len: number): string => {
    let end = from
    while (end < from + len && tar[end] !== 0) end += 1
    return Buffer.from(tar.subarray(from, end)).toString('utf8')
  }
  let at = 0
  while (at + 512 <= tar.length) {
    const name = text(at, 100)
    if (!name) break
    const size = parseInt(text(at + 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(tar[at + 156] || 48)
    const prefix = text(at + 345, 155)
    const full = prefix ? `${prefix}/${name}` : name
    const body = at + 512
    if (type === '0' || type === '\0') files.set(full.replace(/^package\//, ''), tar.subarray(body, body + size))
    at = body + Math.ceil(size / 512) * 512
  }
  return files
}

/** The engine: two tarballs, each checked against what npm says it published. */
export const installEngine = async (
  ctx: ServiceContext,
  progress: InstallProgress = {}
): Promise<{ ok: boolean; error?: string }> => {
  const native = nativeFor()
  if (!native) {
    return { ok: false, error: tr('The speech engine is not available for this computer.') }
  }
  const { tarballs } = engineFor(native)
  if (await engineInstalled(ctx)) return { ok: true }
  if (APP_STORE) return { ok: false, error: tr('The speech engine is missing. Install AutoSermon again.') }
  const dir = engineDir(ctx)
  try {
    if (!progress.quiet) ctx.toast('info', tr('Downloading the speech engine…'))
    for (const tb of tarballs) {
      const tmp = path.join(dir, `${tb.name}-${ENGINE_VERSION}.tgz`)
      await fetchTo(ctx, { label: tr('Speech engine'), url: tb.url, bytes: 10_000_000 }, tmp, progress)
      const bytes = await fs.readFile(tmp)
      await fs.rm(tmp, { force: true })
      const digest = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
      if (digest !== tb.integrity) throw new Error(tr('The speech engine download is damaged. Try again.'))
      for (const [name, body] of untar(new Uint8Array(bytes))) {
        const dest = path.join(dir, tb.name, name)
        await fs.mkdir(path.dirname(dest), { recursive: true })
        await fs.writeFile(dest, body)
      }
    }
    if (!(await engineInstalled(ctx))) throw new Error(tr('The speech engine is incomplete. Try again.'))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const installNvidiaModel = async (
  ctx: ServiceContext,
  id: string,
  progress: InstallProgress = {}
): Promise<{ ok: boolean; error?: string }> => {
  const def = nvidiaModel(id)
  if (!def) return { ok: false, error: tr('Unknown speech model "{id}".', { id }) }
  const engine = await installEngine(ctx, progress)
  if (!engine.ok) return engine
  try {
    const parts = def.stream.files.length + def.settle.files.length
    let part = 0
    for (const c of [def.stream, def.settle]) {
      for (const [name, bytes] of c.files) {
        part += 1
        const dest = path.join(componentDir(ctx, c), name)
        if ((await sizeOf(dest)) === bytes) {
          progress.onBytes?.(bytes)
          continue
        }
        const label = tr('{name} (part {part} of {total})', { name: def.name, part, total: parts })
        await fetchTo(ctx, { label, url: componentUrl(c, name), bytes }, dest, progress)
        const got = await sizeOf(dest)
        if (got !== bytes) throw new Error(tr('The {name} download was incomplete. Try again.', { name: def.name }))
      }
    }
    // The speech model works without them: a failure here is fetched again when the engine starts.
    if (!(await fetchSpeaker(ctx, progress))) log.warn('nvidia: the speaker model was not fetched; the engine will try again when it starts')
    if (!(await fetchExtra(ctx, TAGGER, 'Sound tagger', progress))) log.warn('nvidia: the sound tagger was not fetched; the engine will try again when it starts')
    if (!progress.quiet) ctx.toast('success', tr('{name} installed.', { name: def.name }))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** A small model that goes with the speech models (the speaker model, the tagger): its files, any not already there; false when one could not be fetched whole. */
const fetchExtra = async (ctx: ServiceContext, c: NvidiaComponent, label: string, progress: InstallProgress = {}): Promise<boolean> => {
  try {
    for (const [name, bytes] of c.files) {
      const dest = path.join(componentDir(ctx, c), name)
      if ((await sizeOf(dest)) === bytes) {
        progress.onBytes?.(bytes)
        continue
      }
      await fetchTo(ctx, { label, url: componentUrl(c, name), bytes }, dest, { ...progress, quiet: true })
    }
    return await componentInstalled(ctx, c)
  } catch (err) {
    log.warn(`nvidia: the ${label.toLowerCase()} could not be fetched`, err)
    return false
  }
}

/** The speaker model's files, any not already there; false when one could not be fetched whole. */
const fetchSpeaker = (ctx: ServiceContext, progress: InstallProgress = {}): Promise<boolean> => fetchExtra(ctx, SPEAKER, 'Speaker model', progress)

let speakerFetch: Promise<boolean> | null = null

/**
 * The speaker model for an install from before it, fetched in the background
 * once per run of the app (again after a failure); nothing waits on it and
 * nothing is shown. True once it is there.
 */
export const ensureSpeakerModel = (ctx: ServiceContext): Promise<boolean> => {
  speakerFetch ??= (async () => (await componentInstalled(ctx, SPEAKER)) || ((await engineInstalled(ctx)) && (await fetchSpeaker(ctx))))().then((ok) => {
    if (!ok) speakerFetch = null
    return ok
  })
  return speakerFetch
}

let taggerFetch: Promise<boolean> | null = null

/** The tagger for an install from before it, as ensureSpeakerModel: in the background, once per run (again after a failure). */
export const ensureTaggerModel = (ctx: ServiceContext): Promise<boolean> => {
  taggerFetch ??= (async () => (await componentInstalled(ctx, TAGGER)) || ((await engineInstalled(ctx)) && (await fetchExtra(ctx, TAGGER, 'Sound tagger'))))().then((ok) => {
    if (!ok) taggerFetch = null
    return ok
  })
  return taggerFetch
}
