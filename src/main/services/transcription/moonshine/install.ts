/**
 * Putting Moonshine on a church's computer, with no Python involved.
 *
 * Two pieces. The engine is two libraries that Moonshine publishes inside its
 * Python wheel — a wheel is a zip, so the app fetches it, keeps the two files
 * and throws the rest away. The models are plain files on Moonshine's own
 * CDN, fetched one at a time. Everything is MIT, so both may ship with the
 * app or be fetched on demand; this fetches on demand, beside the whisper
 * models, so an install that never uses Moonshine never downloads it.
 */
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'
import { unzipSync } from 'fflate'
import type { ServiceContext } from '../../../context'
import type { ArchName } from './native'

/** Pinned: this is a binary distribution, and 0.1.5 is what was measured. */
const WHEEL_VERSION = '0.1.5'
const WHEELS: Record<string, { url: string; bytes: number; files: [string, string][] }> = {
  win32: {
    url: 'https://files.pythonhosted.org/packages/ea/05/ad3457baa56170a13829c98327598a4d99d6cd4bdff8ae59df4c47ebdd11/moonshine_voice-0.1.5-py3-none-win_amd64.whl',
    bytes: 16_500_000,
    files: [
      ['moonshine_voice/moonshine.dll', 'moonshine.dll'],
      ['moonshine_voice/onnxruntime.dll', 'onnxruntime.dll']
    ]
  }
}

const CDN = 'https://download.moonshine.ai/model'
/** The build of the weights this app was measured against. */
const BUILD = 'quantized_26_08_21'

export interface MoonshineModelDef {
  id: string
  name: string
  tag: string
  arch: ArchName
  /** The directory Moonshine's CDN publishes it under. */
  remote: string
  files: Array<[string, number]>
}

/**
 * The three streaming sizes, with what each measured on this church's own
 * recordings (an idle laptop, 120-second slices of sermon, reading and
 * announcements, scored against the captions):
 *
 *            sermon   reading   announcements   settled text   CPU
 *   Tiny      11.5%      9.3%           29.9%         0.53 s   ~5 cores
 *   Small      7.7%      4.7%           20.8%         0.60 s   ~6 cores
 *   Medium     8.4%      3.9%           17.7%         1.17 s   ~7 cores
 *
 * whisper Small, which the app otherwise runs on the graphics chip, was
 * 21.1% / 25.6% / 17.0% on the same audio, with settled text at about 2.4 s.
 * Moonshine has no graphics path at all, so every figure above is CPU the
 * projector and the interface also want.
 */
export const MOONSHINE_MODELS: MoonshineModelDef[] = [
  {
    id: 'moonshine-tiny',
    name: 'Moonshine Tiny',
    tag: 'fastest',
    arch: 'tiny-streaming',
    remote: 'tiny-streaming-en',
    files: [
      ['adapter.ort', 1_319_664],
      ['cross_kv.ort', 1_287_544],
      ['decoder_kv.ort', 32_583_720],
      ['encoder.ort', 7_675_440],
      ['frontend.model.ort', 23_344],
      ['frontend.weights.ort', 2_093_464],
      ['streaming_config.json', 509],
      ['tokenizer.bin', 249_974]
    ]
  },
  {
    id: 'moonshine-small',
    name: 'Moonshine Small',
    tag: 'accurate',
    arch: 'small-streaming',
    remote: 'small-streaming-en',
    files: [
      ['adapter.ort', 2_870_368],
      ['cross_kv.ort', 5_356_536],
      ['decoder_kv.ort', 81_878_600],
      ['encoder.ort', 44_148_576],
      ['frontend.model.ort', 26_944],
      ['frontend.weights.ort', 7_769_464],
      ['streaming_config.json', 512],
      ['tokenizer.bin', 249_974]
    ]
  },
  {
    id: 'moonshine-medium',
    name: 'Moonshine Medium',
    tag: 'most accurate',
    arch: 'medium-streaming',
    remote: 'medium-streaming-en',
    files: [
      ['adapter.ort', 3_651_296],
      ['cross_kv.ort', 11_643_776],
      ['decoder_kv.ort', 146_972_408],
      ['decoder_kv_with_attention.ort', 146_813_344],
      ['encoder.ort', 94_705_376],
      ['frontend.model.ort', 28_720],
      ['frontend.weights.ort', 11_889_560],
      ['streaming_config.json', 513],
      ['tokenizer.bin', 249_974]
    ]
  }
]

export const isMoonshine = (id: string): boolean => id.startsWith('moonshine-')
export const moonshineModel = (id: string): MoonshineModelDef | undefined =>
  MOONSHINE_MODELS.find((m) => m.id === id)

export const engineDir = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'moonshine')
export const modelDir = (ctx: ServiceContext, def: MoonshineModelDef): string =>
  path.join(ctx.paths.models, 'moonshine', def.remote)

export const modelBytes = (def: MoonshineModelDef): number => def.files.reduce((sum, [, size]) => sum + size, 0)

const sizeOf = async (file: string): Promise<number> => {
  try {
    const stat = await fs.stat(file)
    return stat.isFile() ? stat.size : 0
  } catch {
    return 0
  }
}

/** A part-downloaded file must not read as installed. */
const complete = (actual: number, expected: number): boolean => actual > 0 && actual >= expected * 0.98

export const engineInstalled = async (ctx: ServiceContext): Promise<boolean> => {
  const wheel = WHEELS[process.platform]
  if (!wheel) return false
  for (const [, name] of wheel.files) {
    if ((await sizeOf(path.join(engineDir(ctx), name))) <= 0) return false
  }
  return true
}

export const modelInstalled = async (ctx: ServiceContext, def: MoonshineModelDef): Promise<boolean> => {
  const dir = modelDir(ctx, def)
  for (const [name, size] of def.files) {
    if (!complete(await sizeOf(path.join(dir, name)), size)) return false
  }
  return true
}

const fetchTo = async (
  ctx: ServiceContext,
  what: { label: string; url: string; bytes: number },
  dest: string
): Promise<void> => {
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
 * The engine: fetch the wheel, keep the two libraries, discard the rest.
 *
 * The wheel is the only place Moonshine publishes the built library — the
 * GitHub release carries the static library and the headers instead — so this
 * uses a Python packaging artefact as a binary channel, pinned to a version
 * that has been measured here.
 */
export const installEngine = async (ctx: ServiceContext): Promise<{ ok: boolean; error?: string }> => {
  const wheel = WHEELS[process.platform]
  if (!wheel) {
    return { ok: false, error: `Moonshine publishes no build for ${process.platform} that this app can install.` }
  }
  if (await engineInstalled(ctx)) return { ok: true }
  const dir = engineDir(ctx)
  const tmp = path.join(dir, `moonshine-${WHEEL_VERSION}.whl`)
  try {
    ctx.toast('info', 'Downloading the Moonshine engine…')
    await fetchTo(ctx, { label: 'Moonshine engine', url: wheel.url, bytes: wheel.bytes }, tmp)
    const zip = unzipSync(new Uint8Array(await fs.readFile(tmp)), {
      filter: (file) => wheel.files.some(([inside]) => inside === file.name)
    })
    for (const [inside, name] of wheel.files) {
      const bytes = zip[inside]
      if (!bytes) throw new Error(`the wheel did not contain ${inside}`)
      await fs.writeFile(path.join(dir, name), bytes)
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
  }
}

export const installMoonshineModel = async (
  ctx: ServiceContext,
  id: string
): Promise<{ ok: boolean; error?: string }> => {
  const def = moonshineModel(id)
  if (!def) return { ok: false, error: `${id} is not a Moonshine model.` }
  const engine = await installEngine(ctx)
  if (!engine.ok) return engine
  const dir = modelDir(ctx, def)
  try {
    for (const [name, bytes] of def.files) {
      if (complete(await sizeOf(path.join(dir, name)), bytes)) continue
      await fetchTo(ctx, { label: `${def.name} (${name})`, url: `${CDN}/${def.remote}/${BUILD}/${name}`, bytes }, path.join(dir, name))
    }
    ctx.toast('success', `${def.name} is installed.`)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
