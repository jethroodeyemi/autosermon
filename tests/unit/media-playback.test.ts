/**
 * Playback copies: which videos get one, at what size, read how, and what an
 * index may say about them. See main/services/media-playback.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  ENCODERS,
  copyArgs,
  copySize,
  decodeThreads,
  needsCopy,
  parseProbe,
  playbackTarget
} from '../../src/main/services/media-playback'
import { coerceMediaAsset } from '../../src/main/services/formats'
import { assetIdOf } from '../../src/shared/media'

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
  })

  it('is null for anything else', () => {
    expect(assetIdOf('https://example.com/a.mp4')).toBeNull()
    expect(assetIdOf('asset://media/background.mp4')).toBeNull()
    expect(assetIdOf('asset://recordings/x.mp4')).toBeNull()
  })
})
