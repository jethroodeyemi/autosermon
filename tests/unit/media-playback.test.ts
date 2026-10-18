/**
 * Playback copies: which videos get one, at what size, read how, and what an
 * index may say about them; and the display copies of huge pictures, which
 * get one, what it is written as, and the queue that makes them. See
 * main/services/media-playback.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  DISPLAY_MAX_SCALE,
  DisplayCopies,
  ENCODERS,
  copyArgs,
  copySize,
  coverScale,
  decodeThreads,
  displayBox,
  displayCopyScript,
  displayCopyType,
  displayNames,
  displayStem,
  mayNeedDisplayCopy,
  needsCopy,
  parseProbe,
  playbackTarget,
  readDisplayAnswer,
  type DisplayBox,
  type PlaybackSize
} from '../../src/main/services/media-playback'
import { coerceMediaAsset } from '../../src/main/services/formats'
import { assetIdOf } from '../../src/shared/media'
import type { MediaAsset } from '../../src/shared/types'

const ID = '28d97de119bb0c22b681786454a5c0e5'

describe('which videos get a copy', () => {
  it('Automatic is 1080p, 720p is 720p, Original is none', () => {
    expect(playbackTarget('auto')).toBe(1080)
    expect(playbackTarget(undefined)).toBe(1080)
    expect(playbackTarget('720')).toBe(720)
    expect(playbackTarget('original')).toBeNull()
  })

  it('a video taller or wider than the size asked for', () => {
    expect(needsCopy(3840, 2160, 1080)).toBe(true)
    expect(needsCopy(2560, 1440, 1080)).toBe(true)
    // A wide 1080-high picture is still wider than 16:9 at 1080.
    expect(needsCopy(2560, 1080, 1080)).toBe(true)
    expect(needsCopy(1920, 1080, 1080)).toBe(false)
    expect(needsCopy(1080, 1920, 1080)).toBe(true)
    expect(needsCopy(1280, 720, 1080)).toBe(false)
    expect(needsCopy(1920, 1080, 720)).toBe(true)
    expect(needsCopy(1280, 720, 720)).toBe(false)
  })
})

describe('the size of a copy', () => {
  it('fits within the size asked for, keeps its shape, and is even', () => {
    expect(copySize(3840, 2160, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(copySize(3840, 2160, 720)).toEqual({ width: 1280, height: 720 })
    // Portrait: 1080 high.
    expect(copySize(2160, 3840, 1080)).toEqual({ width: 608, height: 1080 })
    // Very wide: 1920 wide.
    expect(copySize(5760, 1080, 1080)).toEqual({ width: 1920, height: 360 })
    // An odd source still gives even sides, which H.264 needs.
    const odd = copySize(4095, 2161, 1080)
    expect(odd.width % 2).toBe(0)
    expect(odd.height % 2).toBe(0)
    // Never larger than the original.
    expect(copySize(1280, 720, 1080)).toEqual({ width: 1280, height: 720 })
  })
})

describe('reading ffmpeg’s report on a file', () => {
  it('finds the picture size and the length', () => {
    const report = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'x.mp4':
  Duration: 00:01:34.07, start: 0.000000, bitrate: 50213 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 3840x2160 [SAR 1:1 DAR 16:9], 49890 kb/s, 29.97 fps, 29.97 tbr, 30k tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 317 kb/s (default)`
    expect(parseProbe(report)).toEqual({ width: 3840, height: 2160, seconds: 94.07 })
  })

  it('takes the video stream, not a cover picture listed before it or the audio', () => {
    const report = `  Duration: 00:00:05.00, start: 0.000000
  Stream #0:0: Audio: aac, 44100 Hz, stereo
  Stream #0:1: Video: h264, yuv420p, 1280x720, 30 fps`
    expect(parseProbe(report)).toEqual({ width: 1280, height: 720, seconds: 5 })
  })

  it('no video, no size', () => {
    expect(parseProbe('  Duration: 00:00:05.00\n  Stream #0:0: Audio: mp3, 44100 Hz')).toBeNull()
    expect(parseProbe('x.mp4: Invalid data found when processing input')).toBeNull()
  })
})

describe('how a copy is made', () => {
  it('reads the original in software on half the processor, scales, and puts the index first', () => {
    const args = copyArgs('in.mp4', 'out.mp4', ENCODERS[0]!, { width: 1920, height: 1080 }, 6)
    expect(args).not.toContain('-hwaccel')
    expect(args.slice(args.indexOf('-threads'), args.indexOf('-threads') + 2)).toEqual(['-threads', '6'])
    // Before the input, so it is the decoder's.
    expect(args.indexOf('-threads')).toBeLessThan(args.indexOf('-i'))
    expect(args).toContain('scale=1920:1080')
    expect(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 2)).toEqual(['-c:v', 'h264_nvenc'])
    expect(args.slice(args.indexOf('-b:v'), args.indexOf('-b:v') + 2)).toEqual(['-b:v', '10M'])
    expect(args).toContain('+faststart')
    // The sound when there is some; a silent clip is not an error.
    expect(args).toContain('0:a:0?')
    expect(args[args.length - 1]).toBe('out.mp4')
    expect(copyArgs('in.mp4', 'out.mp4', ENCODERS[0]!, { width: 1280, height: 720 }, 2)).toContain('5M')
  })

  it('half the cores, never fewer than two', () => {
    expect(decodeThreads(12)).toBe(6)
    expect(decodeThreads(4)).toBe(2)
    expect(decodeThreads(2)).toBe(2)
    expect(decodeThreads(1)).toBe(2)
  })

  it('every platform ends with software, which always works', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const list = ENCODERS.filter((e) => e.platforms.includes(platform))
      expect(list[list.length - 1]!.name).toBe('libx264')
    }
  })
})

describe('what an index may say about a copy', () => {
  const row = (playback: unknown): unknown => ({ id: ID, file: `${ID}.mp4`, kind: 'video', name: 'x', playback })

  it('keeps a copy named for its own asset in the playback folder', () => {
    expect(coerceMediaAsset(row({ file: `playback/${ID}-1080.mp4`, target: 1080, width: 3840, height: 2160 }))?.playback).toEqual({
      file: `playback/${ID}-1080.mp4`,
      target: 1080,
      width: 3840,
      height: 2160
    })
    // Measured and small enough: no file.
    expect(coerceMediaAsset(row({ file: null, target: 1080, width: 1920, height: 1080 }))?.playback?.file).toBeNull()
  })

  it('refuses a copy anywhere else, or another asset’s', () => {
    for (const file of ['../../secret.mp4', `playback/../${ID}.mp4`, `playback/ffffffffffffffffffffffffffffffff-1080.mp4`, `${ID}-1080.mp4`, `playback/${ID}-1080.exe`]) {
      expect(coerceMediaAsset(row({ file, target: 1080, width: 3840, height: 2160 }))?.playback?.file, file).toBeNull()
    }
  })

  it('drops one without a size', () => {
    expect(coerceMediaAsset(row({ file: `playback/${ID}-1080.mp4`, target: 1080 }))?.playback).toBeUndefined()
    expect(coerceMediaAsset(row('yes'))?.playback).toBeUndefined()
  })
})

describe('the media id in an address', () => {
  it('is the same for a file and its copy', () => {
    expect(assetIdOf(`asset://media/${ID}.mp4`)).toBe(ID)
    expect(assetIdOf(`asset://media/playback/${ID}-1080.mp4`)).toBe(ID)
    expect(assetIdOf(`asset://media/playback%2F${ID}-720.mp4`)).toBe(ID)
    // A picture's display copy too.
    expect(assetIdOf(`asset://media/display/${ID}-2160.jpg`)).toBe(ID)
    expect(assetIdOf(`asset://media/display/${ID}-1440.webp`)).toBe(ID)
  })

  it('is null for anything else', () => {
    expect(assetIdOf('https://example.com/a.mp4')).toBeNull()
    expect(assetIdOf('asset://media/background.mp4')).toBeNull()
    expect(assetIdOf('asset://recordings/x.mp4')).toBeNull()
  })
})

/* ------------------------------------------------ display copies of pictures */

const picture = (id: string, width: number, height: number, mime = 'image/jpeg'): MediaAsset => ({
  id,
  name: `${id}.jpg`,
  kind: 'image',
  file: `${id}.jpg`,
  mime,
  size: 10,
  width,
  height,
  tags: [],
  createdAt: 1
})

const BOX: DisplayBox = { width: 3840, height: 2160 }

describe('which pictures get a display copy', () => {
  it('covers twice the screen the playback size asks for, and none for Original', () => {
    expect(displayBox('auto')).toEqual({ width: 3840, height: 2160 })
    expect(displayBox(undefined)).toEqual({ width: 3840, height: 2160 })
    expect(displayBox('720')).toEqual({ width: 2560, height: 1440 })
    expect(displayBox('original')).toBeNull()
  })

  it('is scaled to still cover the box, and never up', () => {
    expect(coverScale(6000, 4000, BOX)).toBeCloseTo(0.64)
    // Portrait: as wide as the box.
    expect(coverScale(4000, 6000, BOX)).toBeCloseTo(0.96)
    expect(coverScale(1920, 1080, BOX)).toBe(1)
  })

  it('a still picture well over the box, either way up', () => {
    // A 24 MP camera photo, and a 48 MP phone photo.
    expect(mayNeedDisplayCopy(picture('a', 6000, 4000), BOX)).toBe(true)
    expect(mayNeedDisplayCopy(picture('b', 8000, 6000), BOX)).toBe(true)
    // A phone photo's header gives it on its side; turned upright, it may need none, which the window finds out.
    expect(mayNeedDisplayCopy(picture('c', 4000, 6000), BOX)).toBe(true)
    // Barely over: not worth encoding again.
    expect(mayNeedDisplayCopy(picture('d', 4032, 3024), BOX)).toBe(false)
    expect(mayNeedDisplayCopy(picture('e', 3840, 2160), BOX)).toBe(false)
    expect(mayNeedDisplayCopy(picture('f', 1920, 1080), BOX)).toBe(false)
    expect(coverScale(4032, 3024, BOX)).toBeGreaterThan(DISPLAY_MAX_SCALE)
  })

  it('never a picture that may move, has no size, or is not a picture', () => {
    expect(mayNeedDisplayCopy(picture('g', 8000, 6000, 'image/gif'), BOX)).toBe(false)
    expect(mayNeedDisplayCopy(picture('h', 8000, 6000, 'image/avif'), BOX)).toBe(false)
    expect(mayNeedDisplayCopy(picture('i', 8000, 6000, 'image/svg+xml'), BOX)).toBe(false)
    expect(mayNeedDisplayCopy({ ...picture('j', 0, 0), width: undefined, height: undefined }, BOX)).toBe(false)
    expect(mayNeedDisplayCopy({ ...picture('k', 8000, 6000), kind: 'video', mime: 'video/mp4' }, BOX)).toBe(false)
    expect(mayNeedDisplayCopy(picture('l', 8000, 6000, 'image/png'), BOX)).toBe(true)
    expect(mayNeedDisplayCopy(picture('m', 8000, 6000, 'image/webp'), BOX)).toBe(true)
  })
})

/** A PNG's start: its signature and the chunks named, each with `size` bytes of data. */
const png = (...chunks: Array<[string, number]>): Uint8Array => {
  const parts: number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (const [type, size] of chunks) {
    parts.push((size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255)
    for (const c of type) parts.push(c.charCodeAt(0))
    for (let i = 0; i < size + 4; i += 1) parts.push(0)
  }
  return Uint8Array.from(parts)
}

const letters = (text: string): number[] => [...text].map((c) => c.charCodeAt(0))

/** A WebP's start, with its first chunk and, for VP8X, its flags. */
const webp = (chunk: string, flags = 0): Uint8Array => {
  const out = new Uint8Array(32)
  out.set(letters('RIFF'), 0)
  out.set(letters('WEBP'), 8)
  out.set(letters(chunk), 12)
  out[20] = flags
  return out
}

describe('what a copy is written as', () => {
  it('JPEG for a JPEG, WebP (which keeps transparency) for a still PNG, WebP or BMP', () => {
    expect(displayCopyType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(displayCopyType(png(['IHDR', 13], ['iCCP', 400], ['IDAT', 100]))).toBe('image/webp')
    expect(displayCopyType(webp('VP8 '))).toBe('image/webp')
    expect(displayCopyType(webp('VP8L'))).toBe('image/webp')
    expect(displayCopyType(webp('VP8X', 0x10))).toBe('image/webp')
    expect(displayCopyType(Uint8Array.from(letters('BM\0\0')))).toBe('image/webp')
  })

  it('none for a picture that moves, or whose start does not say', () => {
    // Animated PNG: acTL before the first frame.
    expect(displayCopyType(png(['IHDR', 13], ['acTL', 8], ['IDAT', 100]))).toBeNull()
    // Animated WebP.
    expect(displayCopyType(webp('VP8X', 0x02 | 0x10))).toBeNull()
    // A PNG whose first frame is past what was read: cannot tell.
    expect(displayCopyType(png(['IHDR', 13], ['zTXt', 1000]).subarray(0, 200))).toBeNull()
    expect(displayCopyType(Uint8Array.from([1, 2, 3, 4]))).toBeNull()
    expect(displayCopyType(new Uint8Array(0))).toBeNull()
  })
})

describe('a copy’s name', () => {
  it('is the picture’s id and the box, a hash for an id that is not a safe name', () => {
    expect(displayStem(ID, 2160)).toBe(`${ID}-2160`)
    expect(displayStem('../../x', 2160)).toMatch(/^[0-9a-f]{32}-2160$/)
    expect(displayNames(ID)).toEqual(expect.arrayContaining([`${ID}-2160.jpg`, `${ID}-2160.webp`, `${ID}-2160.none`, `${ID}-1440.jpg`]))
    expect(displayNames(ID).every((n) => n.startsWith(`${ID}-`))).toBe(true)
  })
})

describe('the copier’s script and its answer', () => {
  it('is one expression that reads only the picture asked for, with the box and the type', () => {
    const script = displayCopyScript(`asset://media/${ID}.jpg`, BOX, 'image/jpeg')
    // Parses as a script; not run, it touches nothing.
    expect(() => new Function(script)).not.toThrow()
    expect(script).toContain(JSON.stringify(`asset://media/${ID}.jpg`))
    expect(script).toContain('3840/w,2160/h')
    expect(script).toContain('"image/jpeg"')
    expect(script).toContain('willReadFrequently:true')
    // An address with quotes in it stays a string.
    expect(() => new Function(displayCopyScript(`asset://media/a"b'c.jpg`, BOX, 'image/webp'))).not.toThrow()
  })

  it('takes a copy as its bytes and type', () => {
    const data = `data:image/jpeg;base64,${Buffer.from('copy').toString('base64')}`
    expect(readDisplayAnswer({ width: 3840, height: 2560, data })).toEqual({ made: true, ext: 'jpg', bytes: Buffer.from('copy'), width: 3840, height: 2560 })
    const still = `data:image/webp;base64,${Buffer.from('w').toString('base64')}`
    expect(readDisplayAnswer({ width: 10, height: 10, data: still })).toMatchObject({ made: true, ext: 'webp' })
  })

  it('says when none is needed, when the picture cannot be drawn at all, and when it failed this time', () => {
    expect(readDisplayAnswer({ none: true, width: 4000, height: 6000 })).toEqual({ made: false, none: true })
    expect(readDisplayAnswer({ error: 'decode' })).toEqual({ made: false, none: false, reason: 'decode', lasting: true })
    expect(readDisplayAnswer({ error: 'load' })).toEqual({ made: false, none: false, reason: 'load', lasting: false })
    const bad: unknown[] = [
      null,
      'x',
      {},
      { width: 1, height: 1, data: 'data:text/html;base64,AA==' },
      { width: 0, height: 1, data: 'data:image/jpeg;base64,AA==' },
      { width: 1, height: 1, data: 'data:image/jpeg;base64,' }
    ]
    for (const said of bad) expect(readDisplayAnswer(said), JSON.stringify(said)).toMatchObject({ made: false, none: false, lasting: false })
  })
})

describe('the queue that makes them', () => {
  /** A host whose copies finish when the test says so. */
  const host = (assets: MediaAsset[], size: { value: PlaybackSize } = { value: 'auto' }) => {
    const made: string[] = []
    const onDisk = new Set<string>()
    const waiting: Array<() => void> = []
    const failing = new Set<string>()
    return {
      made,
      failing,
      /** Lets the copy being made finish, and what follows it start. */
      finish: async (): Promise<void> => {
        waiting.shift()?.()
        await new Promise((r) => setTimeout(r, 0))
      },
      host: {
        size: () => size.value,
        assets: () => assets,
        get: (id: string) => assets.find((a) => a.id === id),
        has: (asset: MediaAsset, box: number) => onDisk.has(`${asset.id}-${box}`),
        make: async (asset: MediaAsset, box: DisplayBox) => {
          made.push(`${asset.id}-${box.height}`)
          await new Promise<void>((r) => waiting.push(r))
          if (failing.has(asset.id)) throw new Error('could not')
          onDisk.add(`${asset.id}-${box.height}`)
        }
      }
    }
  }

  it('makes each picture that wants one, one at a time, and no others', async () => {
    const h = host([picture('a', 6000, 4000), picture('small', 1920, 1080), picture('b', 8000, 6000)])
    const q = new DisplayCopies(h.host)
    q.scan()
    expect(h.made).toEqual(['a-2160'])
    expect(q.making()).toBe('a')
    await h.finish()
    expect(h.made).toEqual(['a-2160', 'b-2160'])
    await h.finish()
    expect(q.busy()).toBe(false)
    // Made: not again.
    q.scan()
    expect(h.made).toHaveLength(2)
  })

  it('puts a picture just added at the front', async () => {
    const h = host([picture('a', 6000, 4000), picture('b', 6000, 4000), picture('c', 6000, 4000)])
    const q = new DisplayCopies(h.host)
    q.scan()
    q.soon('c')
    await h.finish()
    expect(h.made).toEqual(['a-2160', 'c-2160'])
    await h.finish()
    await h.finish()
    expect(h.made).toEqual(['a-2160', 'c-2160', 'b-2160'])
  })

  it('does not try a failed copy again this session', async () => {
    const h = host([picture('a', 6000, 4000)])
    const q = new DisplayCopies(h.host)
    h.failing.add('a')
    q.scan()
    await h.finish()
    q.scan()
    q.soon('a')
    expect(h.made).toEqual(['a-2160'])
    expect(q.busy()).toBe(false)
  })

  it('makes none for Original, and looks again when the size changes part-way', async () => {
    const size = { value: 'original' as PlaybackSize }
    const h = host([picture('a', 6000, 4000), picture('b', 6000, 4000)], size)
    const q = new DisplayCopies(h.host)
    q.scan()
    expect(h.made).toEqual([])
    size.value = 'auto'
    q.scan()
    expect(h.made).toEqual(['a-2160'])
    // Settings asks for 720p while a's copy is made; the scan that follows skips a, being made.
    size.value = '720'
    q.scan()
    await h.finish()
    expect(h.made).toEqual(['a-2160', 'b-1440'])
    await h.finish()
    expect(h.made).toEqual(['a-2160', 'b-1440', 'a-1440'])
    await h.finish()
    expect(q.busy()).toBe(false)
  })

  it('takes a deleted picture off the queue, and its deletion waits for a copy being made', async () => {
    const h = host([picture('a', 6000, 4000), picture('b', 6000, 4000)])
    const q = new DisplayCopies(h.host)
    q.scan()
    let forgotten = false
    const forgetting = q.forget('a').then(() => (forgotten = true))
    await q.forget('b')
    await new Promise((r) => setTimeout(r, 0))
    expect(forgotten).toBe(false)
    await h.finish()
    await forgetting
    expect(forgotten).toBe(true)
    expect(h.made).toEqual(['a-2160'])
    expect(q.busy()).toBe(false)
  })

  it('stops for good', async () => {
    const h = host([picture('a', 6000, 4000), picture('b', 6000, 4000)])
    const q = new DisplayCopies(h.host)
    q.scan()
    q.stop()
    await h.finish()
    q.scan()
    expect(h.made).toEqual(['a-2160'])
  })
})
