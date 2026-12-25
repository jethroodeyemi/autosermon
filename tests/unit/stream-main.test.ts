/**
 * The stream's main-process parts: the encoder's arguments and what it says
 * as it sends, and the online vision model's answer read as signals. The
 * switchers have tests of their own (atem.test.ts, soft-switcher.test.ts).
 */
import { describe, expect, it } from 'vitest'
import { buildFor, encoderError, progressReader, sendArgs } from '../../src/main/services/stream/encoder'
import { parseVision, visionPrompt } from '../../src/main/services/stream/vision'

describe('the encoder', () => {
  it('has a pinned build for every platform the app ships on', () => {
    for (const [p, a] of [
      ['win32', 'x64'],
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['linux', 'x64'],
      ['linux', 'arm64']
    ]) {
      const b = buildFor(p, a)
      expect(b, `${p}-${a}`).not.toBeNull()
      expect(b!.gz).toMatch(/^[0-9a-f]{64}$/)
      expect(b!.bin).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(buildFor('win32', 'ia32')).toBeNull()
  })

  it('passes the picture through and makes the sound AAC, as FLV to the server', () => {
    const args = sendArgs('rtmps://a.rtmps.youtube.com/live2/key')
    expect(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 2)).toEqual(['-c:v', 'copy'])
    expect(args).toContain('aac')
    expect(args.slice(-1)).toEqual(['rtmps://a.rtmps.youtube.com/live2/key'])
    expect(args[args.indexOf('-f') + 1]).toBe('flv')
    expect(args[args.indexOf('-i') + 1]).toBe('pipe:0')
  })

  it('makes the picture itself when the window could not record H.264', () => {
    const args = sendArgs('rtmp://x/y', { copy: false, kbps: 4500, fps: 30 })
    expect(args).toContain('libx264')
    expect(args[args.indexOf('-b:v') + 1]).toBe('4500k')
    expect(args[args.indexOf('-g') + 1]).toBe('60')
  })

  it('reads its progress a block at a time, however the text arrives', () => {
    const blocks: unknown[] = []
    const read = progressReader((p) => blocks.push(p))
    read('frame=10\nfps=0.00\nbitrate=2500.4kbits/s\nout_time_us=2000000\nspe')
    read('ed=1.01x\nprogress=continue\nframe=40\nfps=29.97\nbitrate=N/A\nspeed=N/A\nprogress=continue\n')
    expect(blocks).toEqual([
      { fps: 0, kbps: 2500, speed: 1.01, seconds: 2 },
      { fps: 29.97, kbps: 0, speed: 0, seconds: 0 }
    ])
  })

  it('says why it stopped in words, and never with the key in them', () => {
    expect(encoderError('...\nrtmps://a/live2/SECRETKEY: Connection refused\n', 'SECRETKEY')).toBe('Could not reach the streaming server. Check the internet connection.')
    expect(encoderError('Error writing trailer of rtmp://x/SECRETKEY: Broken pipe', 'SECRETKEY')).toBe('The streaming server closed the connection.')
    const odd = encoderError('something odd about rtmp://x/SECRETKEY', 'SECRETKEY')
    expect(odd).not.toContain('SECRETKEY')
    expect(odd).toMatch(/^The stream stopped: something odd about rtmp:\/\/x\/…/)
    expect(encoderError('', 'k')).toBe('The stream stopped.')
  })
})

describe('online vision', () => {
  const tiles = [
    { source: 'cam:a', label: 'Pulpit' },
    { source: 'cam:b', label: 'Choir' },
    { source: 'atem:3', label: 'Camera 3' }
  ]

  it('names every source it shows', () => {
    expect(visionPrompt(tiles)).toBe('The picture shows 3 sources: "Pulpit", "Choir", "Camera 3".')
  })

  it('reads people and activity as signals, by source, ignoring what it was not shown', () => {
    const text = JSON.stringify({
      sources: [
        { label: 'pulpit', people: 1, activity: 0.3 },
        { label: 'Choir', people: 14.4, activity: 2 },
        { label: 'Balcony', people: 3, activity: 0.5 },
        { label: 'Camera 3', people: -2, activity: 'lots' }
      ]
    })
    expect(parseVision(text, tiles)).toEqual({
      'cam:a': { people: 1, motion: 0.3 * 0.2 },
      'cam:b': { people: 14, motion: 0.2 },
      'atem:3': { people: 0, motion: 0 }
    })
  })

  it('an answer that is not JSON gives nothing', () => {
    expect(parseVision('I see a church.', tiles)).toEqual({})
  })
})
