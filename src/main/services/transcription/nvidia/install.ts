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
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'
import os from 'node:os'
import { gunzipSync } from 'fflate'
import type { ServiceContext } from '../../../context'

/** Pinned: a binary distribution, and 1.13.8 is what was measured. */
const ENGINE_VERSION = '1.13.8'
interface Tarball {
  name: string
  url: string
  integrity: string
}
const ENGINE: Record<string, Tarball[]> = {
  win32: [
    {
      name: 'sherpa-onnx-node',
      url: `https://registry.npmjs.org/sherpa-onnx-node/-/sherpa-onnx-node-${ENGINE_VERSION}.tgz`,
      integrity: 'sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag=='
    },
    {
      name: 'sherpa-onnx-win-x64',
      url: `https://registry.npmjs.org/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-${ENGINE_VERSION}.tgz`,
      integrity: 'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g=='
    }
  ]
}
/** The files the engine cannot run without, to tell an install from a half-install. */
const ENGINE_FILES = ['sherpa-onnx-node/sherpa-onnx.js', 'sherpa-onnx-win-x64/sherpa-onnx.node', 'sherpa-onnx-win-x64/onnxruntime.dll']

/** One exported model: where it is published and exactly what it holds. */
export interface NvidiaComponent {
  /** Directory under models/nvidia, and the name the export was published under. */
  dir: string
  repo: string
  files: Array<[string, number]>
}

export const NEMOTRON_560: NvidiaComponent = {
  dir: 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25',
  repo: 'csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25',
  files: [
    ['encoder.int8.onnx', 652_916_849],
    ['decoder.int8.onnx', 7_257_753],
    ['joiner.int8.onnx', 1_735_862],
    ['tokens.txt', 8_952]
  ]
}
export const NEMOTRON_160: NvidiaComponent = {
  dir: 'sherpa-onnx-nemotron-speech-streaming-en-0.6b-160ms-int8-2026-04-25',
  repo: 'csukuangfj2/sherpa-onnx-nemotron-speech-streaming-en-0.6b-160ms-int8-2026-04-25',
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
  files: [
    ['encoder.int8.onnx', 652_184_296],
    ['decoder.int8.onnx', 7_257_753],
    ['joiner.int8.onnx', 1_739_080],
    ['tokens.txt', 9_384]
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
}

/**
 * Two ways to pair them, measured on 17 slices of this church's recordings
 * against whisper Small as the app heard it (see driver.ts). The 560 ms
 * stream is the one to run: words a median 0.45 s after they are said on
 * about two and a half cores. The 160 ms stream halves that and costs six.
 */
export const NVIDIA_MODELS: NvidiaModelDef[] = [
  {
    id: 'nvidia-nemotron-parakeet',
    name: 'NVIDIA Nemotron + Parakeet',
    tag: 'accurate, settles fast',
    stream: NEMOTRON_560,
    chunkSeconds: 0.56,
    settle: PARAKEET_V2
  },
  {
    id: 'nvidia-nemotron-parakeet-160',
    name: 'NVIDIA Nemotron 160 ms + Parakeet',
    tag: 'quickest words',
    stream: NEMOTRON_160,
    chunkSeconds: 0.16,
    settle: PARAKEET_V2
  }
]

/** The app's default speech model. */
export const NVIDIA_DEFAULT = 'nvidia-nemotron-parakeet'

/**
 * Whether this computer can carry the pair: both models in memory are about
 * 1.4 GB, and two threads each keep up at 0.3 of real time on a 2019 six-core
 * laptop. Below this the whisper models, which scale down, are recommended.
 */
export const fitsNvidia = (): boolean => os.totalmem() >= 6 * 1024 ** 3 && os.cpus().length >= 4

export const isNvidia = (id: string): boolean => id.startsWith('nvidia-')
export const nvidiaModel = (id: string): NvidiaModelDef | undefined => NVIDIA_MODELS.find((m) => m.id === id)

export const nvidiaRoot = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'nvidia')
export const engineDir = (ctx: ServiceContext): string => path.join(nvidiaRoot(ctx), 'engine')
export const componentDir = (ctx: ServiceContext, c: NvidiaComponent): string => path.join(nvidiaRoot(ctx), c.dir)
/** Where the addon's JavaScript half is, for `require`. */
export const addonDir = (ctx: ServiceContext): string => path.join(engineDir(ctx), 'sherpa-onnx-node')

const componentBytes = (c: NvidiaComponent): number => c.files.reduce((sum, [, size]) => sum + size, 0)
/** Both halves; a pair shares the settling model, which is only fetched once. */
export const modelBytes = (def: NvidiaModelDef): number => componentBytes(def.stream) + componentBytes(def.settle)

const sizeOf = async (file: string): Promise<number> => {
  try {
    const stat = await fs.stat(file)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

export const engineInstalled = async (ctx: ServiceContext): Promise<boolean> => {
  if (!ENGINE[process.platform]) return false
  for (const file of ENGINE_FILES) {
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

const fetchTo = async (ctx: ServiceContext, what: { label: string; url: string; bytes: number }, dest: string): Promise<void> => {
  const part = `${dest}.part`
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const res = await fetch(what.url)
  if (!res.ok || !res.body) throw new Error(`${what.label}: download failed (${res.status} ${res.statusText}).`)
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
      const pct = Math.floor((seen / total) * 100)
      if (pct >= said + 25 && pct < 100) {
        said = pct - (pct % 25)
        ctx.toast('info', `${what.label}: ${said}%`)
      }
    }
    out.end()
    await once(out, 'finish')
    await fs.rename(part, dest)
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
export const installEngine = async (ctx: ServiceContext): Promise<{ ok: boolean; error?: string }> => {
  const tarballs = ENGINE[process.platform]
  if (!tarballs) return { ok: false, error: `sherpa-onnx publishes no build for ${process.platform} that this app can install.` }
  if (await engineInstalled(ctx)) return { ok: true }
  const dir = engineDir(ctx)
  try {
    ctx.toast('info', 'Downloading the NVIDIA speech engine…')
    for (const tb of tarballs) {
      const tmp = path.join(dir, `${tb.name}-${ENGINE_VERSION}.tgz`)
      await fetchTo(ctx, { label: 'Speech engine', url: tb.url, bytes: 10_000_000 }, tmp)
      const bytes = await fs.readFile(tmp)
      await fs.rm(tmp, { force: true })
      const digest = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
      if (digest !== tb.integrity) throw new Error(`${tb.name} did not match the checksum npm publishes for it.`)
      for (const [name, body] of untar(new Uint8Array(bytes))) {
        const dest = path.join(dir, tb.name, name)
        await fs.mkdir(path.dirname(dest), { recursive: true })
        await fs.writeFile(dest, body)
      }
    }
    if (!(await engineInstalled(ctx))) throw new Error('the engine is missing files after unpacking.')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export const installNvidiaModel = async (ctx: ServiceContext, id: string): Promise<{ ok: boolean; error?: string }> => {
  const def = nvidiaModel(id)
  if (!def) return { ok: false, error: `${id} is not an NVIDIA model.` }
  const engine = await installEngine(ctx)
  if (!engine.ok) return engine
  try {
    for (const c of [def.stream, def.settle]) {
      for (const [name, bytes] of c.files) {
        const dest = path.join(componentDir(ctx, c), name)
        if ((await sizeOf(dest)) === bytes) continue
        await fetchTo(ctx, { label: `${def.name} (${name})`, url: `https://huggingface.co/${c.repo}/resolve/main/${name}`, bytes }, dest)
        const got = await sizeOf(dest)
        if (got !== bytes) throw new Error(`${name} arrived at ${got} bytes; ${bytes} were expected.`)
      }
    }
    ctx.toast('success', `${def.name} is installed.`)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
