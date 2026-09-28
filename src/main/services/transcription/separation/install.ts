/**
 * Putting the voice separator on a church's computer, fetched on demand.
 *
 * Two pieces, as the NVIDIA engine has: a runtime and a model. The runtime is
 * onnxruntime's Node package, whose Windows build carries DirectML — any
 * graphics card Windows 10 drives, with no CUDA to match to a driver, which is
 * what defeated the other routes on the GTX 1650 this was built on. Its
 * tarball carries every platform; only the Windows files are kept. The model
 * is UVR-MDX-NET Voc_FT from the Ultimate Vocal Remover project, checked
 * against the digest of the copy that was measured.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ServiceContext } from '../../../context'
import { fetchTo, sizeOf, untar } from '../nvidia/install'

const RUNTIME_VERSION = '1.30.0'
const RUNTIME = [
  {
    name: 'onnxruntime-node',
    url: `https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-${RUNTIME_VERSION}.tgz`,
    integrity: 'sha512-twhs1C2C/BFkz1yc5OY0KIU2GUq6DURO7hD4bx5Q2Qy3nAMJwRXW8xU3NVczE29VA9lolLOYepoD8fjTGOfIqw==',
    /** Its JavaScript, and the one platform's binaries. */
    keep: (file: string): boolean =>
      file === 'package.json' || file.startsWith('dist/') || file.startsWith(`bin/napi-v6/${process.platform}/${process.arch}/`)
  },
  {
    name: 'onnxruntime-common',
    url: `https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-${RUNTIME_VERSION}.tgz`,
    integrity: 'sha512-7fdVWjAID1dVhH/G8qK3APARunV4VkBFoCQAP7qp4Wkab0mrorvmc+sqiT+mKXOzDqdjN5j+/Z9nb4gzNPWcyA==',
    keep: (file: string): boolean => file === 'package.json' || file.startsWith('dist/')
  }
]
/** What the runtime cannot load without, to tell an install from a half-install. */
const RUNTIME_FILES = [
  'onnxruntime-node/dist/index.js',
  'onnxruntime-common/dist/cjs/index.js',
  `onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime_binding.node`,
  `onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll`,
  `onnxruntime-node/bin/napi-v6/win32/x64/DirectML.dll`
]

export const SEPARATION_MODEL = {
  file: 'UVR-MDX-NET-Voc_FT.onnx',
  url: 'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx',
  bytes: 66_762_490,
  sha256: '534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111'
}

export const separationRoot = (ctx: ServiceContext): string => path.join(ctx.paths.models, 'separation')
/** Where `require('onnxruntime-node')` resolves from, with onnxruntime-common beside it. */
export const runtimeDir = (ctx: ServiceContext): string => path.join(separationRoot(ctx), 'node_modules')
export const separationModelPath = (ctx: ServiceContext): string => path.join(separationRoot(ctx), SEPARATION_MODEL.file)

/** Only Windows is built for: DirectML is the graphics route this was measured on. */
export const separationSupported = (): boolean => process.platform === 'win32' && process.arch === 'x64'

export const separationInstalled = async (ctx: ServiceContext): Promise<boolean> => {
  if (!separationSupported()) return false
  for (const file of RUNTIME_FILES) if ((await sizeOf(path.join(runtimeDir(ctx), file))) <= 0) return false
  return (await sizeOf(separationModelPath(ctx))) === SEPARATION_MODEL.bytes
}

export const installSeparation = async (ctx: ServiceContext): Promise<{ ok: boolean; error?: string }> => {
  if (!separationSupported()) return { ok: false, error: 'Separating voices needs Windows on a 64-bit processor.' }
  if (await separationInstalled(ctx)) return { ok: true }
  try {
    ctx.toast('info', 'Downloading the voice separator…')
    for (const pkg of RUNTIME) {
      const tmp = path.join(separationRoot(ctx), `${pkg.name}-${RUNTIME_VERSION}.tgz`)
      await fetchTo(ctx, { label: 'Voice separator runtime', url: pkg.url, bytes: 120_000_000 }, tmp)
      const bytes = await fs.readFile(tmp)
      await fs.rm(tmp, { force: true })
      const digest = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
      if (digest !== pkg.integrity) throw new Error(`${pkg.name} did not match the checksum npm publishes for it.`)
      for (const [name, body] of untar(new Uint8Array(bytes))) {
        if (!pkg.keep(name)) continue
        const dest = path.join(runtimeDir(ctx), pkg.name, name)
        await fs.mkdir(path.dirname(dest), { recursive: true })
        await fs.writeFile(dest, body)
      }
    }
    const model = separationModelPath(ctx)
    if ((await sizeOf(model)) !== SEPARATION_MODEL.bytes) {
      await fetchTo(ctx, { label: 'Voice separator model', url: SEPARATION_MODEL.url, bytes: SEPARATION_MODEL.bytes }, model)
    }
    const digest = createHash('sha256').update(await fs.readFile(model)).digest('hex')
    if (digest !== SEPARATION_MODEL.sha256) {
      await fs.rm(model, { force: true })
      throw new Error('the separation model did not match the copy that was measured.')
    }
    if (!(await separationInstalled(ctx))) throw new Error('the separator is missing files after unpacking.')
    ctx.toast('success', 'The voice separator is installed.')
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
