/**
 * The stream's main-process parts: the encoder's arguments and what it says
 * as it sends, the online vision model's answer read as signals, an ATEM's
 * state as the page sees it, and the controller driving a (pretend) ATEM
 * Mini Extreme — including the switcher that never answers.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildFor, encoderError, progressReader, sendArgs } from '../../src/main/services/stream/encoder'
import { parseVision, visionPrompt } from '../../src/main/services/stream/vision'
import { atemView, busInputs, firmwareName, offView } from '../../src/main/services/stream/atem-view'
import { ANSWER_MS, AtemController } from '../../src/main/services/stream/atem'
import { FakeAtem, miniExtremeState } from '../../src/main/services/stream/atem-fake'
import type { AtemView } from '../../src/shared/types'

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
    expect(odd).toMatch(/^The encoder stopped: something odd about rtmp:\/\/x\/…/)
    expect(encoderError('', 'k')).toBe('The encoder stopped.')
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

describe('an ATEM as the page sees it', () => {
  it('names the model and firmware it reports', () => {
    const view = atemView(miniExtremeState(), '10.0.0.9')
    expect(view).toMatchObject({ status: 'connected', address: '10.0.0.9', model: 'ATEM Mini Extreme', firmware: '8.1.1', frameRate: 30 })
    expect(firmwareName(0x20016)).toBe('7.2')
    expect(firmwareName(0x2ffff)).toBe('protocol 2.65535')
  })

  it('offers the sources its buses take: not the program and preview outputs, nor a media player’s key', () => {
    const ids = busInputs(miniExtremeState()).map((i) => i.id)
    expect(ids).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 1000, 2001, 2002, 3010, 3020, 6000])
    expect(busInputs(miniExtremeState()).find((i) => i.id === 3)).toEqual({ id: 3, short: 'Cam3', long: 'Camera 3', kind: 'external' })
  })

  it('carries the buses, keys, downstream keys, streaming, recording, macros, audio and multiview', () => {
    const view = atemView(miniExtremeState(), 'x')
    expect(view.me).toMatchObject({ program: 1, preview: 2, style: 'mix', rate: 25, next: { background: true, keys: [false, false, false, false] } })
    expect(view.me?.keys).toHaveLength(4)
    expect(view.dsks).toHaveLength(2)
    expect(view.streaming).toMatchObject({ state: 'idle', service: 'YouTube' })
    expect(view.recording).toMatchObject({ state: 'idle', error: null })
    expect(view.macros).toEqual([
      { index: 0, name: 'Wide shot' },
      { index: 1, name: 'Picture in picture' }
    ])
    expect(view.audio?.kind).toBe('fairlight')
    expect(view.audio?.channels.find((c) => c.input === 1301)).toMatchObject({ mix: 'afv', gainDb: -10 })
    expect(view.multiview).toMatchObject({ windowCount: 16, layout: 13 })
  })

  it('a switcher that has not answered is an empty panel', () => {
    expect(offView('1.2.3.4', 'connecting', 'why')).toMatchObject({ status: 'connecting', address: '1.2.3.4', error: 'why', inputs: [], me: null })
  })
})

describe('the controller', () => {
  let fake: FakeAtem
  let views: AtemView[]
  let ctl: AtemController

  const start = async (address = '10.0.0.9'): Promise<void> => {
    views = []
    fake = new FakeAtem()
    ctl = new AtemController(() => fake, (v) => views.push(v))
    await ctl.connect(address)
    await vi.waitFor(() => expect(ctl.view().status).toBe('connected'))
  }

  afterEach(async () => {
    vi.useRealTimers()
    await ctl?.dispose()
  })

  it('connects and builds the panel from what the switcher reports', async () => {
    await start()
    expect(ctl.connected).toBe(true)
    expect(ctl.view().model).toBe('ATEM Mini Extreme')
    expect(views.map((v) => v.status)).toEqual(expect.arrayContaining(['connecting', 'connected']))
  })

  it('refuses an address that is not one, and a switcher that is not there says so', async () => {
    const c = new AtemController(() => new FakeAtem(), () => undefined)
    await expect(c.connect('')).rejects.toThrow(/IP address/)
    await expect(c.connect('not an address!')).rejects.toThrow(/not an IP address/)
    vi.useFakeTimers()
    await c.connect('nobody')
    expect(c.view().status).toBe('connecting')
    vi.advanceTimersByTime(ANSWER_MS + 10)
    expect(c.view().error).toMatch(/No switcher answered at nobody/)
    await c.dispose()
  })

  it('cuts, previews and runs a transition to its end', async () => {
    await start()
    await ctl.command({ kind: 'preview', input: 5 })
    await ctl.command({ kind: 'cut' })
    expect(fake.state?.video.mixEffects[0]?.programInput).toBe(5)
    await ctl.command({ kind: 'preview', input: 2 })
    await ctl.command({ kind: 'rate', frames: 3 })
    await ctl.command({ kind: 'auto' })
    await vi.waitFor(() => expect(fake.state?.video.mixEffects[0]?.programInput).toBe(2))
    expect(fake.sent).toEqual(expect.arrayContaining(['preview 5', 'cut', 'mix rate 3', 'auto']))
  })

  it('what the next transition takes: never nothing', async () => {
    await start()
    await ctl.command({ kind: 'next', part: 0, on: true })
    expect(fake.state?.video.mixEffects[0]?.transitionProperties.nextSelection.sort()).toEqual([1, 2])
    await ctl.command({ kind: 'next', part: 'background', on: false })
    await ctl.command({ kind: 'next', part: 0, on: false })
    expect(fake.state?.video.mixEffects[0]?.transitionProperties.nextSelection).toEqual([1])
  })

  it('refuses what the switcher does not have', async () => {
    await start()
    await expect(ctl.command({ kind: 'program', input: 99 })).rejects.toThrow(/no input 99/)
    await expect(ctl.command({ kind: 'keyOnAir', key: 4, on: true })).rejects.toThrow(/4 upstream keys/)
    await expect(ctl.command({ kind: 'dskOnAir', dsk: 2, on: true })).rejects.toThrow(/2 downstream keys/)
    await expect(ctl.command({ kind: 'macro', index: 7 })).rejects.toThrow(/no macro 8/)
    await expect(ctl.command({ kind: 'audio', input: 42, mix: 'on' })).rejects.toThrow(/no audio input 42/)
    await expect(ctl.command({ kind: 'program', input: -1 })).rejects.toThrow(/whole number/)
    await expect(ctl.command({ kind: 'nope' } as never)).rejects.toThrow(/no such control/)
  })

  it('sets the audio mix in the units the switcher keeps', async () => {
    await start()
    await ctl.command({ kind: 'audio', input: 3, mix: 'off', gainDb: -12.5 })
    const p = fake.state?.fairlight?.inputs[3]?.sources['-65280']?.properties
    expect(p).toMatchObject({ mixOption: 1, faderGain: -1250 })
  })

  it('a dropped switcher is lost, not off, and comes back', async () => {
    await start()
    fake.drop()
    expect(ctl.view().status).toBe('lost')
    fake.rejoin()
    expect(ctl.view().status).toBe('connected')
  })

  it('nothing is sent with no switcher', async () => {
    const c = new AtemController(() => new FakeAtem(), () => undefined)
    await expect(c.command({ kind: 'cut' })).rejects.toThrow(/No switcher is connected/)
  })
})

describe('the real library', () => {
  it('has every method the controller calls, as the pretend switcher does', async () => {
    const { Atem } = await import('atem-connection')
    const real = new Atem({ disableMultithreaded: true }) as unknown as Record<string, unknown>
    const fake = new FakeAtem() as unknown as Record<string, unknown>
    const used = [
      'connect', 'disconnect', 'destroy', 'on', 'removeAllListeners',
      'changeProgramInput', 'changePreviewInput', 'cut', 'autoTransition', 'fadeToBlack',
      'setTransitionStyle', 'setMixTransitionSettings', 'setDipTransitionSettings', 'setWipeTransitionSettings',
      'setDVETransitionSettings', 'setStingerTransitionSettings', 'setTransitionPosition', 'previewTransition',
      'setUpstreamKeyerOnAir', 'setDownstreamKeyOnAir', 'setDownstreamKeyTie', 'autoDownstreamKey',
      'macroRun', 'macroStop', 'startStreaming', 'stopStreaming', 'setStreamingService', 'startRecording', 'stopRecording',
      'setFairlightAudioMixerSourceProps', 'setClassicAudioMixerInputProps', 'setMultiViewerWindowSource'
    ]
    for (const name of used) {
      expect(typeof real[name], `atem-connection has ${name}`).toBe('function')
      expect(typeof fake[name], `the pretend switcher has ${name}`).toBe('function')
    }
    await (real.destroy as () => Promise<void>)()
  })

  it('a switcher that is not there leaves it connecting, and says so', async () => {
    const { Atem } = await import('atem-connection')
    const views: AtemView[] = []
    const ctl = new AtemController(() => new Atem({ disableMultithreaded: true }) as never, (v) => views.push(v))
    try {
      await ctl.connect('127.0.0.1')
      expect(ctl.view().status).toBe('connecting')
      await vi.waitFor(() => expect(ctl.view().error).toMatch(/No switcher answered at 127\.0\.0\.1/), { timeout: ANSWER_MS + 3000 })
      expect(ctl.connected).toBe(false)
    } finally {
      await ctl.dispose()
    }
    expect(ctl.view().status).toBe('off')
  }, 15_000)
})
