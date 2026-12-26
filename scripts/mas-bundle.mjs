/**
 * Gathers the programs the Mac App Store's copy carries, into build-mas/.
 *
 * Every other copy downloads them when they are first needed. Apple does not
 * allow that (rule 2.5.2), so this one is built with them inside:
 *
 *   engine/   sherpa-onnx, the same two npm packages at the same version and
 *             digests as src/main/services/transcription/nvidia/install.ts
 *   ffmpeg    built here from its own source, without x264: the ready-made
 *             build the other copies use is under the GPL, which the App
 *             Store's terms do not go with. This one is LGPL and encodes with
 *             the Mac's own hardware.
 *
 * Run on a Mac with Apple silicon: node scripts/mas-bundle.mjs
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = 'build-mas'
const FFMPEG = {
  url: 'https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz',
  sha256: '8684f4b00f94b85461884c3719382f1261f0d9eb3d59640a1f4ac0873616f968'
}

const fetched = async (url) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

/** The engine's version and digests, read out of the source so there is one list of them. */
export const enginePackages = (source) => {
  const version = /ENGINE_VERSION = '([^']+)'/.exec(source)?.[1]
  const packages = ['sherpa-onnx-node', 'sherpa-onnx-darwin-arm64'].map((name) => ({
    name,
    url: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
    integrity: new RegExp(`'${name}',\\s*'(sha512-[^']+)'`).exec(source)?.[1]
  }))
  if (!version || packages.some((p) => !p.integrity)) throw new Error('install.ts no longer lists the engine as this script reads it')
  return packages
}

const main = async () => {
  rmSync(OUT, { recursive: true, force: true })
  const work = join(process.env.RUNNER_TEMP ?? tmpdir(), 'mas-bundle')
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })

  for (const p of enginePackages(readFileSync('src/main/services/transcription/nvidia/install.ts', 'utf8'))) {
    const body = await fetched(p.url)
    if (`sha512-${createHash('sha512').update(body).digest('base64')}` !== p.integrity) throw new Error(`${p.name}: wrong digest`)
    const tgz = join(work, `${p.name}.tgz`)
    writeFileSync(tgz, body)
    const dir = join(OUT, 'engine', p.name)
    mkdirSync(dir, { recursive: true })
    execFileSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components=1'])
  }

  const source = await fetched(FFMPEG.url)
  if (createHash('sha256').update(source).digest('hex') !== FFMPEG.sha256) throw new Error('ffmpeg: wrong digest')
  writeFileSync(join(work, 'ffmpeg.tar.xz'), source)
  execFileSync('tar', ['-xf', 'ffmpeg.tar.xz'], { cwd: work })
  const cwd = join(work, 'ffmpeg-6.1.1')
  const run = (program, args) => execFileSync(program, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'] })
  run('./configure', [
    '--disable-autodetect',
    '--disable-doc',
    '--disable-debug',
    '--disable-ffplay',
    '--disable-ffprobe',
    '--enable-videotoolbox',
    '--enable-audiotoolbox',
    '--enable-securetransport',
    '--enable-zlib',
    '--extra-cflags=-mmacosx-version-min=14.0',
    '--extra-ldflags=-mmacosx-version-min=14.0'
  ])
  run('make', [`-j${cpus().length}`, 'ffmpeg'])
  copyFileSync(join(cwd, 'ffmpeg'), join(OUT, 'ffmpeg'))
  chmodSync(join(OUT, 'ffmpeg'), 0o755)
  const about = execFileSync(join(OUT, 'ffmpeg'), ['-hide_banner', '-L'], { encoding: 'utf8' })
  if (!/Lesser General Public/.test(about)) throw new Error('ffmpeg was not built under the LGPL')
  copyFileSync(join(cwd, 'COPYING.LGPLv2.1'), join(OUT, 'ffmpeg-LICENSE.txt'))
  console.log('build-mas is ready')
}

if (process.argv[1]?.endsWith('mas-bundle.mjs')) await main()
