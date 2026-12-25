/**
 * The encoder: an ffmpeg build downloaded the first time a church streams.
 *
 * It does no encoding of its own. The stream window's MediaRecorder makes the
 * H.264 picture with whatever the graphics card offers, and ffmpeg only
 * repackages it, turns the Opus sound into AAC and sends it to YouTube over
 * RTMPS — which is why a static build of about 30 MB is all it takes, and why
 * it is fetched rather than shipped with every copy of the app.
 *
 * Each platform's build is pinned to the release and checked against the
 * digests GitHub publishes for it, compressed and unpacked, so a file that
 * has been tampered with or cut short is never run.
 */
import { tr } from '../../../shared/i18n'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { once } from 'node:events'
import path from 'node:path'
import { createGunzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { spawn } from 'node:child_process'
import { APP_STORE, bundled } from '../../app-store'
import { INSTALL_MS, renameWhenFree } from '../../rename'

const RELEASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1'

interface Build {
  asset: string
  /** sha256 of the .gz as published, and of the program inside it. */
  gz: string
  bin: string
  bytes: number
}

/** ffmpeg 6.1.1, as ffmpeg-static publishes it, for each platform the app ships on. */
const BUILDS: Record<string, Build> = {
  'win32-x64': {
    asset: 'ffmpeg-win32-x64.gz',
    gz: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    bin: '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
    bytes: 29_581_307
  },
  'darwin-arm64': {
    asset: 'ffmpeg-darwin-arm64.gz',
    gz: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
    bin: 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
    bytes: 19_246_198
  },
  'darwin-x64': {
    asset: 'ffmpeg-darwin-x64.gz',
    gz: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    bin: 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
    bytes: 25_296_431
  },
  'linux-x64': {
    asset: 'ffmpeg-linux-x64.gz',
    gz: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
    bin: 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99',
    bytes: 29_354_986
  },
  'linux-arm64': {
    asset: 'ffmpeg-linux-arm64.gz',
    gz: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
    bin: '6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce',
    bytes: 25_568_691
  }
}

export const buildFor = (platform: string = process.platform, arch: string = process.arch): Build | null =>
  BUILDS[`${platform}-${arch}`] ?? null

/** Where the encoder lives once downloaded. */
export const encoderPath = (modelsDir: string): string =>
  APP_STORE ? bundled('ffmpeg') : path.join(modelsDir, 'ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')

/**
 * The encoder to run: a test or a church can point at one of its own with
 * AUTOSERMON_FFMPEG; otherwise the downloaded one, when it is there.
 */
export const findEncoder = (modelsDir: string): string | null => {
  const own = process.env.AUTOSERMON_FFMPEG
  if (own && existsSync(own)) return own
  const mine = encoderPath(modelsDir)
  return existsSync(mine) ? mine : null
}

const sha256Of = async (file: string): Promise<string> => {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** Whether the program answers: a build for the wrong machine, or one cut short, does not. */
export const encoderRuns = (binary: string): Promise<boolean> =>
  new Promise((resolve) => {
    try {
      const child = spawn(binary, ['-hide_banner', '-version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      let out = ''
      child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
      const timer = setTimeout(() => {
        child.kill()
        resolve(false)
      }, 15_000)
      child.on('error', () => {
        clearTimeout(timer)
        resolve(false)
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        resolve(code === 0 && /ffmpeg version/.test(out))
      })
    } catch {
      resolve(false)
    }
  })

let installing: Promise<string> | null = null

/**
 * Downloads, checks and unpacks the encoder; resolves with its path. A second
 * call while one runs waits for the same download.
 */
export const installEncoder = (modelsDir: string, onPercent: (percent: number) => void, fetchImpl: typeof fetch = fetch): Promise<string> => {
  installing ??= (async () => {
    try {
      const build = buildFor()
      if (!build) throw new Error(tr('Streaming from this computer is not supported on this system.'))
      if (APP_STORE) throw new Error(tr('The encoder is missing. Install AutoSermon again.'))
      const dest = encoderPath(modelsDir)
      const dir = path.dirname(dest)
      await fs.mkdir(dir, { recursive: true })
      const gz = path.join(dir, `${build.asset}.part`)
      const res = await fetchImpl(`${RELEASE}/${build.asset}`)
      if (!res.ok || !res.body) throw new Error(tr('Could not set up streaming. Check the internet connection.'))
      const total = Number(res.headers.get('content-length') ?? 0) || build.bytes
      const out = createWriteStream(gz)
      const reader = res.body.getReader()
      let seen = 0
      let said = -1
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          seen += value.byteLength
          if (!out.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength))) await once(out, 'drain')
          const pct = Math.min(99, Math.floor((seen / total) * 100))
          if (pct !== said) onPercent((said = pct))
        }
        out.end()
        await once(out, 'finish')
      } catch (err) {
        out.destroy()
        throw err
      }
      if ((await sha256Of(gz)) !== build.gz) throw new Error(tr('Could not set up streaming. Try again.'))
      const unpacked = `${dest}.part`
      let bytes = 0
      const hash = createHash('sha256')
      await pipeline(
        createReadStream(gz),
        createGunzip(),
        new Transform({
          transform(chunk: Buffer, _enc, done) {
            bytes += chunk.length
            hash.update(chunk)
            done(null, chunk)
          }
        }),
        createWriteStream(unpacked, { mode: 0o755 })
      )
      await fs.rm(gz, { force: true })
      if (hash.digest('hex') !== build.bin || bytes === 0) {
        await fs.rm(unpacked, { force: true })
        throw new Error(tr('Could not set up streaming. Try again.'))
      }
      await fs.chmod(unpacked, 0o755)
      await renameWhenFree(unpacked, dest, INSTALL_MS)
      if (!(await encoderRuns(dest))) {
        await fs.rm(dest, { force: true })
        throw new Error(tr('Streaming from this computer is not supported on this system.'))
      }
      onPercent(100)
      return dest
    } finally {
      installing = null
    }
  })()
  return installing
}

/* ------------------------------------------------------------- sending */

/** What ffmpeg says as it sends: its -progress lines, gathered. */
export interface EncoderProgress {
  fps: number
  kbps: number
  speed: number
  /** Seconds of stream sent so far. */
  seconds: number
}

/** Reads ffmpeg's -progress output (key=value lines) a block at a time. */
export const progressReader = (onBlock: (p: EncoderProgress) => void): ((text: string) => void) => {
  let rest = ''
  let block: Record<string, string> = {}
  return (text: string) => {
    rest += text
    const lines = rest.split(/\r?\n/)
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const eq = line.indexOf('=')
      if (eq < 0) continue
      const key = line.slice(0, eq).trim()
      const value = line.slice(eq + 1).trim()
      block[key] = value
      if (key === 'progress') {
        const kbps = parseFloat(block.bitrate ?? '')
        const speed = parseFloat(block.speed ?? '')
        const us = Number(block.out_time_us ?? block.out_time_ms ?? 0)
        onBlock({
          fps: parseFloat(block.fps ?? '') || 0,
          kbps: Number.isFinite(kbps) ? Math.round(kbps) : 0,
          speed: Number.isFinite(speed) ? speed : 0,
          seconds: Number.isFinite(us) && us > 0 ? us / 1_000_000 : 0
        })
        block = {}
      }
    }
  }
}

/**
 * The arguments that send the stream window's recording to `url`: the
 * picture as it is, the sound as AAC, in FLV over RTMP or RTMPS.
 */
export const sendArgs = (
  url: string,
  video: { copy: boolean; kbps: number; fps: number } = { copy: true, kbps: 6000, fps: 30 },
  audioKbps = 128
): string[] => [
  '-hide_banner',
  '-loglevel',
  'error',
  '-nostats',
  '-progress',
  'pipe:1',
  '-fflags',
  '+genpts',
  '-i',
  'pipe:0',
  '-map',
  '0:v:0',
  '-map',
  '0:a:0?',
  // The picture as recorded; a computer that could not record H.264 has it made here instead.
  ...(video.copy
    ? ['-c:v', 'copy']
    : [
        '-c:v',
        // The App Store copy's encoder is built without x264, whose licence the App Store does not allow.
        ...(APP_STORE ? ['h264_videotoolbox', '-realtime', '1'] : ['libx264', '-preset', 'veryfast', '-tune', 'zerolatency']),
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        `${video.kbps}k`,
        '-maxrate',
        `${video.kbps}k`,
        '-bufsize',
        `${video.kbps * 2}k`,
        '-g',
        String(video.fps * 2)
      ]),
  '-c:a',
  'aac',
  '-b:a',
  `${audioKbps}k`,
  '-ar',
  '48000',
  '-f',
  'flv',
  '-flvflags',
  'no_duration_filesize',
  url
]

/** Makes an encoder error readable without the stream key in it. */
export const encoderError = (stderr: string, key: string): string => {
  const line = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop()
  const said = (line ?? '').split(key).join('…')
  if (/Connection refused|Network is unreachable|could not resolve|Failed to resolve|Name or service not known/i.test(said)) {
    return tr('Could not reach the streaming server. Check the internet connection.')
  }
  if (/Input\/output error|Broken pipe|end of file|Connection reset/i.test(said)) return tr('The streaming server closed the connection.')
  if (/401|403|Unauthorized|Forbidden/i.test(said)) return tr('The streaming server refused the stream key.')
  return said ? tr('The stream stopped: {reason}', { reason: said.slice(0, 200) }) : tr('The stream stopped.')
}
