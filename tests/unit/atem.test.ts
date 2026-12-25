/**
 * An ATEM behind the Live page: its state read as the switcher the page
 * shows, in the page's units and back, and every press on the panel sent to
 * a (pretend) ATEM Mini Extreme — including the switcher that never answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Enums from 'atem-connection/dist/enums'
import type { AtemState } from 'atem-connection'
import {
  atemColor,
  atemInput,
  atemKey,
  atemView,
  busSources,
  chromaSample,
  colorOf,
  dveBox,
  fairlightGain,
  firmwareName,
  framesOf,
  offView,
  patternNumber,
  superBox
} from '../../src/main/services/stream/atem-view'
import { ANSWER_MS, AtemController } from '../../src/main/services/stream/atem'
import { AtemCameras, cameraControls, cameraMessage, cameraReset } from '../../src/main/services/stream/atem-camera'
import { FakeAtem, miniExtremeState } from '../../src/main/services/stream/atem-fake'
import { PIP_POSITIONS, WIPE_PATTERNS, pipPositionOf, type SwitcherCommand, type SwitcherLevels, type SwitcherView } from '../../src/shared/switcher'

type Deep<T> = { -readonly [K in keyof T]: Deep<T[K]> }
const state = (change?: (s: Deep<AtemState>) => void): AtemState => {
  const s = miniExtremeState()
  change?.(s as Deep<AtemState>)
  return s
}

describe('its units', () => {
  it('an input is a source by its number, and back', () => {
    expect(atemKey(3)).toBe('atem:3')
    expect(atemInput('atem:3010')).toBe(3010)
    for (const no of ['cam:3', 'atem:', 'atem:-1', 3, null, 'atem:1x']) expect(atemInput(no)).toBeNull()
  })

  it('times are frames of its picture, one at least', () => {
    expect(framesOf(1000, 29.97)).toBe(30)
    expect(framesOf(500, 25)).toBe(13)
    expect(framesOf(5, 30)).toBe(1)
    expect(framesOf(60_000, 60)).toBe(250)
  })

  it('a color goes and comes back as it was', () => {
    for (const c of ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#808080', '#c8102e', '#00b140', '#123456']) {
      const back = colorOf(atemColor(c))
      for (const at of [1, 3, 5]) expect(Math.abs(parseInt(back.slice(at, at + 2), 16) - parseInt(c.slice(at, at + 2), 16)), `${c} ${back}`).toBeLessThanOrEqual(1)
    }
    expect(atemColor('#ff0000')).toEqual({ hue: 0, saturation: 1000, luma: 500 })
    expect(atemColor('#0000ff').hue).toBe(2400)
  })

  it('a chroma key samples a color by its brightness and color differences', () => {
    expect(chromaSample('#ffffff')).toEqual({ sampledY: 10_000, sampledCb: 0, sampledCr: 0 })
    const green = chromaSample('#00b140')
    expect(green.sampledY).toBeGreaterThan(4500)
    expect(green.sampledCb).toBeLessThan(0)
    expect(green.sampledCr).toBeLessThan(0)
  })

  it('a box is on its grid of 32 by 18, up being more, with the crop as a mask', () => {
    const corner = PIP_POSITIONS.find((p) => p.id === 'topRight')!.place
    const at = dveBox(corner)
    expect(at).toMatchObject({ sizeX: 300, sizeY: 300, maskEnabled: false })
    expect(at.positionX).toBeCloseTo((corner.x - 0.5) * 32_000, -1)
    expect(at.positionY).toBeGreaterThan(0)
    const half = dveBox(PIP_POSITIONS.find((p) => p.id === 'leftHalf')!.place)
    expect(half).toMatchObject({ positionX: -8000, positionY: 0, sizeX: 1000, maskEnabled: true, maskLeft: 8000, maskRight: 8000, maskTop: 0 })
    expect(superBox(corner)).toMatchObject({ size: 300, cropped: false, x: Math.round((corner.x - 0.5) * 3200) })
  })

  it('the bottom of a fader is silence', () => {
    expect(fairlightGain(-60)).toBe(-10_000)
    expect(fairlightGain(-12.5)).toBe(-1250)
    expect(fairlightGain(40)).toBe(1000)
  })

  it('patterns are numbered as the switcher numbers them', () => {
    expect(patternNumber('leftToRight')).toBe(0)
    expect(patternNumber('circle')).toBe(Enums.Pattern.CircleIris)
    expect(patternNumber('topRightDiagonal')).toBe(Enums.Pattern.TopRightDiagonal)
    expect(WIPE_PATTERNS).toHaveLength(18)
  })
})

describe('an ATEM as the page sees it', () => {
  it('names the model and firmware it reports', () => {
    expect(atemView(state(), '10.0.0.9')).toMatchObject({ kind: 'atem', status: 'connected', address: '10.0.0.9', model: 'ATEM Mini Extreme', firmware: '8.1.1' })
    expect(firmwareName(0x20016)).toBe('7.2')
    expect(firmwareName(0x2ffff)).toBe('protocol 2.65535')
  })

  it('offers the sources its buses take: not the program and preview outputs, nor a media player’s key', () => {
    expect(busSources(state()).map((s) => s.key)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 1000, 2001, 2002, 3010, 3020, 6000].map(atemKey))
    expect(busSources(state()).find((s) => s.key === 'atem:3')).toEqual({ key: 'atem:3', short: 'Cam3', long: 'Camera 3', kind: 'input' })
    const view = atemView(state(), 'x')
    expect(view.keySources.map((s) => s.short)).toEqual(['MP1K', 'MP2K'])
    // Its outputs can take the program, the preview and the multiview too, though not each other.
    expect(view.outSources.map((s) => s.short)).toEqual(expect.arrayContaining(['Pgm', 'Pvw', 'MV1', 'Cam1']))
    expect(view.outSources.map((s) => s.short)).not.toContain('Out1')
  })

  it('carries the buses, the transition, keys, players, super source, mixer, outputs and the rest', () => {
    const view = atemView(state(), 'x')
    expect(view).toMatchObject({ program: 'atem:1', preview: 'atem:2', macroRunning: null, macroRecording: null })
    expect(view.transition).toMatchObject({ style: 'mix', rateMs: 833, active: false, position: 0, preview: false, dip: 'atem:2001', next: { background: true, keys: [false, false, false, false] } })
    expect(view.transition.dve).toEqual({ move: null, reverse: false, flipFlop: false })
    expect(view.transition.sting).toEqual({ player: 0, durationMs: 1667, triggerMs: 833, mixMs: 833 })
    expect(view.fade).toEqual({ black: false, active: false, clock: null, rateMs: 833 })
    expect(view.keys).toHaveLength(4)
    expect(view.keys[0]).toMatchObject({ type: 'luma', fill: 'atem:3010', key: 'atem:3011', onAir: false, luma: { clip: 0.1, gain: 0.7 }, dve: { x: 0.5, y: 0.5, size: 0.5 } })
    expect(view.dsks).toHaveLength(2)
    expect(view.dsks[0]).toMatchObject({ fill: 'atem:3010', onAir: false, tie: false, rateMs: 833 })
    expect(view.colors).toEqual([
      { source: 'atem:2001', color: '#000000' },
      { source: 'atem:2002', color: '#ffffff' }
    ])
    expect(view.pool).toEqual([
      { id: 'still:0', name: 'Logo' },
      { id: 'still:1', name: 'Welcome' }
    ])
    expect(view.players.map((p) => [p.source, p.media?.name, p.clip])).toEqual([
      ['atem:3010', 'Logo', false],
      ['atem:3020', 'Welcome', false]
    ])
    expect(view.super?.boxes.map((b) => [b.on, b.source, b.x, b.size])).toEqual([
      [true, 'atem:1', 0.25, 0.5],
      [true, 'atem:2', 0.75, 0.5],
      [false, 'atem:3', 0.5, 0.5],
      [false, 'atem:4', 0.5, 0.5]
    ])
    expect(view.super).toMatchObject({ background: 'atem:0', border: { on: false } })
    expect(view.outs).toEqual([
      { id: '0', name: 'Output 1', source: 'atem:10010' },
      { id: '1', name: 'Output 2', source: 'atem:9001' }
    ])
    expect(view.macros).toEqual([
      { id: '0', name: 'Wide shot' },
      { id: '1', name: 'Picture in picture' }
    ])
    expect(view.multiview).toMatchObject({ windowCount: 16, layout: 13, swapped: false })
    expect(view.multiview?.windows[4]).toEqual({ index: 4, source: 'atem:10010' })
    expect(view.streaming).toMatchObject({ state: 'idle', service: 'YouTube', seconds: 0 })
    expect(view.recording).toEqual({ state: 'idle', seconds: 0, error: null, minutesLeft: 600, disks: 1, iso: null, name: 'AutoSermon' })
  })

  it('its mixer: a sound beside its picture where it has one, and the headphones', () => {
    const { audio } = atemView(state(), 'x')
    expect(audio?.channels.find((c) => c.id === '3')).toEqual({ id: '3', name: 'Cam3', source: 'atem:3', mix: 'afv', gainDb: 0, delayMs: 0 })
    expect(audio?.channels.find((c) => c.id === '1301')).toMatchObject({ name: 'Mic 1', source: null, gainDb: -10 })
    expect(audio).toMatchObject({ masterDb: 0, headphones: { on: true, gainDb: 0 } })
    // The mixer's 2001 is a media player's sound; the video input 2001 is a color.
    const withPlayers = state((s) => Object.assign(s.fairlight!.inputs, { 2001: structuredClone(s.fairlight!.inputs[1]) }))
    expect(atemView(withPlayers, 'x').audio?.channels.find((c) => c.id === '2001')).toMatchObject({ name: 'MP1', source: 'atem:3010' })
  })

  it('an older mixer is read in decibels as it keeps them', () => {
    const old = state((s) => {
      delete s.fairlight
      Object.assign(s, {
        audio: { numberOfChannels: 2, hasMonitor: false, channels: { 1: { mixOption: Enums.AudioMixOption.On, gain: -6, balance: 0 }, 2: { mixOption: Enums.AudioMixOption.Off, gain: -Infinity, balance: 0 } }, master: { gain: 3, balance: 0, followFadeToBlack: false } }
      })
    })
    expect(atemView(old, 'x').audio).toEqual({
      channels: [
        { id: '1', name: 'Cam1', source: 'atem:1', mix: 'on', gainDb: -6, delayMs: null },
        { id: '2', name: 'Cam2', source: 'atem:2', mix: 'off', gainDb: -60, delayMs: null }
      ],
      masterDb: 3,
      headphones: null
    })
  })

  it('a model without a DVE, a stinger or a super source says so', () => {
    const mini = atemView(
      state((s) => {
        s.info.capabilities!.DVEs = 0
        s.info.capabilities!.stingers = 0
        s.video.superSources = []
        delete s.streaming
        delete s.recording
      }),
      'x'
    )
    expect(mini.transition).toMatchObject({ dve: null, sting: null })
    expect(mini).toMatchObject({ super: null, streaming: null, recording: null })
  })

  it('a switcher that has not answered is an empty panel', () => {
    expect(offView('1.2.3.4', 'connecting', 'why')).toMatchObject({ kind: 'atem', status: 'connecting', address: '1.2.3.4', error: 'why', sources: [], keys: [], program: null, audio: null })
  })
})

describe('its cameras', () => {
  const values = (o: Record<string, number[]>): Map<string, number[]> => new Map(Object.entries(o))

  it('shows the controls a camera has reported, in the words on the camera', () => {
    const shown = cameraControls(values({ '1.13': [6], '1.12': [50], '1.2': [5600, 10], '8.6': [0, 1], '0.0': [0.25] }))
    expect(shown.map((c) => [c.id, c.text, +c.value.toFixed(3), c.auto])).toEqual([
      ['gain', '+6 dB', 0.375, null],
      ['shutter', '1/50', 0.143, null],
      ['focus', '25%', 0.25, false],
      ['whiteBalance', '5600 K', 0.413, false],
      ['tint', '+10', 0.6, null],
      ['saturation', '100%', 0.5, null]
    ])
  })

  it('a press sends the parameter whole, with only its own number changed', () => {
    const v = values({ '1.13': [0], '1.2': [5600, 10], '8.0': [0.1, 0.2, 0.3, 0], '0.0': [0.5] })
    expect(cameraMessage(v, { control: 'gain', step: 1 })).toMatchObject({ category: 1, parameter: 13, numbers: [2] })
    expect(cameraMessage(v, { control: 'whiteBalance', step: 1 })).toMatchObject({ category: 1, parameter: 2, numbers: [5700, 10] })
    expect(cameraMessage(v, { control: 'tint', value: 0.5 })).toMatchObject({ numbers: [5600, 0] })
    expect(cameraMessage(v, { control: 'black', value: 1 })).toMatchObject({ category: 8, parameter: 0, numbers: [0.1, 0.2, 0.3, 1] })
    // Automatic is a press of its own, with nothing in it.
    expect(cameraMessage(v, { control: 'focus', auto: true })).toMatchObject({ category: 0, parameter: 1, numbers: [] })
    expect(cameraMessage(v, { control: 'gain', auto: true })).toBeNull()
    expect(cameraMessage(v, { control: 'iris', value: 0.5 })).toBeNull()
    expect(cameraReset()).toMatchObject({ category: 8, parameter: 7, numbers: [] })
  })

  it('keeps what arrives by camera, and shows only those on the switcher', () => {
    const cameras = new AtemCameras()
    expect(cameras.take([{ source: 1, category: 0, parameter: 0, properties: { numberData: [0.4] } }, { nothing: true }, null])).toBe(true)
    cameras.take([{ source: 99, category: 0, parameter: 0, properties: { numberData: [0.4] } }])
    expect(cameras.take([{ source: 2, category: 0, parameter: 0, properties: { numberData: [] } }])).toBe(false)
    expect(Object.keys(cameras.view(state()))).toEqual(['atem:1'])
    cameras.clear()
    expect(cameras.view(state())).toEqual({})
  })
})

describe('the controller', () => {
  let fake: FakeAtem
  let views: SwitcherView[]
  let levels: SwitcherLevels[]
  let ctl: AtemController

  const press = (c: SwitcherCommand): Promise<void> => ctl.command(c)
  /** What the switcher was sent after `run`. */
  const sent = async (run: () => Promise<unknown>): Promise<string[]> => {
    const before = fake.sent.length
    await run()
    return fake.sent.slice(before)
  }
  const now = (): SwitcherView => atemView(fake.state!, 'x')

  beforeEach(async () => {
    views = []
    levels = []
    fake = new FakeAtem()
    ctl = new AtemController(() => fake, { view: (v) => views.push(v), levels: (l) => levels.push(l) })
    await ctl.connect('10.0.0.9')
    await vi.waitFor(() => expect(ctl.view().status).toBe('connected'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await ctl.dispose()
  })

  it('connects and builds the panel from what the switcher reports, its cameras with it', () => {
    expect(ctl.connected).toBe(true)
    expect(ctl.view()).toMatchObject({ model: 'ATEM Mini Extreme', program: 'atem:1' })
    expect(Object.keys(ctl.view().cameras)).toEqual(['atem:1', 'atem:2'])
    expect(views.map((v) => v.status)).toEqual(expect.arrayContaining(['connecting', 'connected']))
  })

  it('refuses an address that is not one, and a switcher that is not there says so', async () => {
    const c = new AtemController(() => new FakeAtem(), { view: () => undefined })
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
    await press({ kind: 'preview', source: 'atem:5' })
    await press({ kind: 'cut' })
    expect(now().program).toBe('atem:5')
    await press({ kind: 'preview', source: 'atem:2' })
    await press({ kind: 'rate', ms: 100 })
    await press({ kind: 'auto' })
    await vi.waitFor(() => expect(now().program).toBe('atem:2'))
    expect(fake.sent).toEqual(expect.arrayContaining(['preview 5', 'cut', 'mix {"rate":3}', 'auto']))
    await press({ kind: 'position', position: 0.5 })
    expect(now().transition).toMatchObject({ active: true, position: 0.5 })
    await press({ kind: 'position', position: 1 })
    expect(now().transition).toMatchObject({ active: false, position: 0 })
  })

  it('what the next transition takes: never nothing', async () => {
    await press({ kind: 'next', part: 0, on: true })
    expect(now().transition.next).toEqual({ background: true, keys: [true, false, false, false] })
    await press({ kind: 'next', part: 'background', on: false })
    await press({ kind: 'next', part: 0, on: false })
    expect(now().transition.next).toEqual({ background: true, keys: [false, false, false, false] })
  })

  it('the style with its pattern or move, and the settings of each', async () => {
    await press({ kind: 'style', style: 'wipe', pattern: 'circle' })
    await press({ kind: 'rate', ms: 1000 })
    await press({ kind: 'wipe', set: { softness: 0.25, border: 0.05, borderSource: 'atem:2002', x: 0.25, reverse: true } })
    expect(now().transition).toMatchObject({ style: 'wipe', rateMs: 1000 })
    expect(now().transition.wipe).toEqual({ pattern: 'circle', softness: 0.25, border: 0.05, borderSource: 'atem:2002', x: 0.25, y: 0.5, reverse: true, flipFlop: false })
    await press({ kind: 'style', style: 'dve', move: 'squeezeLeft' })
    await press({ kind: 'dve', set: { flipFlop: true } })
    expect(now().transition).toMatchObject({ style: 'dve', dve: { move: 'squeezeLeft', reverse: false, flipFlop: true } })
    await press({ kind: 'style', style: 'dip' })
    await press({ kind: 'dip', source: 'atem:2002' })
    expect(now().transition).toMatchObject({ style: 'dip', dip: 'atem:2002' })
    await press({ kind: 'style', style: 'sting' })
    await press({ kind: 'sting', set: { player: 1, durationMs: 2000, triggerMs: 500, mixMs: 200 } })
    expect(now().transition).toMatchObject({ style: 'sting', rateMs: 2000, sting: { player: 1, durationMs: 2000, triggerMs: 500, mixMs: 200 } })
    // A press sends what it changes, and nothing it does not.
    expect(await sent(() => press({ kind: 'wipe', set: { flipFlop: true } }))).toEqual(['wipe {"flipFlop":true}'])
    await press({ kind: 'previewTransition', on: true })
    expect(now().transition.preview).toBe(true)
    await press({ kind: 'fadeRate', ms: 500 })
    expect(now().fade.rateMs).toBe(500)
  })

  it('a key takes a media player with its own key, and any other source with itself', async () => {
    await press({ kind: 'key', key: 0, set: { type: 'luma', fill: 'atem:3020' } })
    expect(now().keys[0]).toMatchObject({ type: 'luma', fill: 'atem:3020', key: 'atem:3021' })
    await press({ kind: 'key', key: 0, set: { fill: 'atem:4' } })
    expect(now().keys[0]).toMatchObject({ fill: 'atem:4', key: 'atem:4' })
    await press({ kind: 'key', key: 0, set: { key: 'atem:5' } })
    expect(now().keys[0]).toMatchObject({ fill: 'atem:4', key: 'atem:5' })
    await press({ kind: 'dsk', dsk: 1, set: { fill: 'atem:3010', luma: { preMultiplied: true, clip: 0.2 }, rateMs: 1000 } })
    expect(now().dsks[1]).toMatchObject({ fill: 'atem:3010', key: 'atem:3011', rateMs: 1000, luma: { preMultiplied: true, clip: 0.2 } })
  })

  it('every kind of key takes its settings, and shows them as they were set', async () => {
    await press({ kind: 'key', key: 1, set: { luma: { clip: 0.25, invert: true } } })
    expect(now().keys[1].luma).toEqual({ preMultiplied: false, clip: 0.25, gain: 0.7, invert: true })
    await press({ kind: 'key', key: 1, set: { type: 'chroma', chroma: { color: '#00b140', spill: 0.8 } } })
    const { chroma } = now().keys[1]
    expect(chroma).toMatchObject({ foreground: 0.5, spill: 0.8 })
    for (const at of [1, 3, 5]) expect(Math.abs(parseInt(chroma.color.slice(at, at + 2), 16) - parseInt('#00b140'.slice(at, at + 2), 16))).toBeLessThanOrEqual(2)
    await press({ kind: 'key', key: 1, set: { type: 'pattern', pattern: { pattern: 'diamond', size: 0.4, invert: true } } })
    expect(now().keys[1]).toMatchObject({ type: 'pattern', pattern: { pattern: 'diamond', size: 0.4, softness: 0, x: 0.5, y: 0.5, invert: true } })
    await press({ kind: 'key', key: 1, set: { type: 'dve', dve: { x: 0.25, size: 0.4, crop: { left: 0.1, top: 0, right: 0, bottom: 0 }, border: { on: true, width: 0.01, color: '#ff0000' } } } })
    expect(now().keys[1]).toMatchObject({ type: 'dve', dve: { x: 0.25, y: 0.5, size: 0.4, crop: { left: 0.1, right: 0 }, border: { on: true, width: 0.01, color: '#ff0000' } } })
  })

  it('picture in picture is Key 1 as a box where the button says', async () => {
    await press({ kind: 'pip', on: true, position: 'bottomLeft' })
    expect(now().keys[0]).toMatchObject({ type: 'dve', onAir: true })
    expect(pipPositionOf(now().keys[0])).toBe('bottomLeft')
    await press({ kind: 'pip', position: 'rightHalf' })
    expect(pipPositionOf(now().keys[0])).toBe('rightHalf')
    await press({ kind: 'pip', on: false })
    expect(now().keys[0]).toMatchObject({ type: 'dve', onAir: false })
  })

  it('downstream keys go on and off, tie, and fade by themselves', async () => {
    await press({ kind: 'dsk', dsk: 0, set: { rateMs: 100 } })
    await press({ kind: 'dskAuto', dsk: 0 })
    await vi.waitFor(() => expect(now().dsks[0]).toMatchObject({ onAir: true, active: false }))
    await press({ kind: 'dskOnAir', dsk: 0, on: false })
    await press({ kind: 'dskTie', dsk: 0, on: true })
    expect(now().dsks[0]).toMatchObject({ onAir: false, tie: true })
  })

  it('colors, the super source and its boxes', async () => {
    await press({ kind: 'color', color: 1, value: '#c8102e' })
    expect(now().colors[1].color).toBe('#c8102e')
    await press({ kind: 'superBox', box: 2, set: { on: true, source: 'atem:7', x: 0.2, y: 0.8, size: 0.25 } })
    expect(now().super?.boxes[2]).toMatchObject({ on: true, source: 'atem:7', x: 0.2, size: 0.25 })
    expect(now().super?.boxes[2].y).toBeCloseTo(0.8, 2)
    await press({ kind: 'super', set: { background: 'atem:2002', border: { on: true, color: '#0000ff' }, layout: 'four' } })
    expect(now().super).toMatchObject({ background: 'atem:2002', border: { on: true, color: '#0000ff' } })
    expect(now().super?.boxes.map((b) => b.on)).toEqual([true, true, true, true])
    // What is in a box stays when only its place changes.
    expect(await sent(() => press({ kind: 'superBox', box: 0, set: { x: 0.3 } }))).toEqual([expect.not.stringContaining('source')])
  })

  it('a media player takes what is in the pool, and a picture sent to it goes in the first free place', async () => {
    await press({ kind: 'player', player: 0, media: 'still:1', loop: true, playing: true })
    expect(now().players[0]).toMatchObject({ media: { id: 'still:1', name: 'Welcome' }, loop: true })
    expect(await sent(() => press({ kind: 'player', player: 0, begin: true }))).toEqual(['player 0 {"atBeginning":true}'])
    await expect(press({ kind: 'player', player: 0, media: 'still:9' })).rejects.toThrow(/media pool/)
    const picture = Buffer.alloc(1920 * 1080 * 4)
    expect(ctl.picture).toEqual({ width: 1920, height: 1080 })
    await ctl.upload('Harvest', picture, 1)
    expect(now().players[1].media).toEqual({ id: 'still:2', name: 'Harvest' })
    // The same picture again goes over itself.
    expect((await sent(() => ctl.upload('Harvest', picture)))[0]).toMatch(/^still 2 Harvest/)
  })

  it('sets the mixer in the units the switcher keeps', async () => {
    await press({ kind: 'audio', channel: '3', mix: 'off', gainDb: -12.5, delayMs: 100 })
    expect(fake.state?.fairlight?.inputs[3]?.sources['-65280']?.properties).toMatchObject({ mixOption: Enums.FairlightAudioMixOption.Off, faderGain: -1250, framesDelay: 3 })
    expect(now().audio?.channels.find((c) => c.id === '3')).toMatchObject({ mix: 'off', gainDb: -12.5, delayMs: 100 })
    await press({ kind: 'master', gainDb: -3 })
    await press({ kind: 'headphones', on: false, gainDb: -20 })
    expect(now().audio).toMatchObject({ masterDb: -3, headphones: { on: false, gainDb: -20 } })
  })

  it('meters only while they are watched', async () => {
    ctl.meter(true)
    await vi.waitFor(() => expect(levels.at(-1)).toEqual({ channels: expect.objectContaining({ 1: [-18, -20], 1301: [-18, -20] }), master: [-12, -14] }))
    ctl.meter(false)
    expect(fake.sent.at(-1)).toBe('levels off')
  })

  it('a camera answers a press, and one with no such control says so', async () => {
    await press({ kind: 'camera', source: 'atem:1', control: 'whiteBalance', step: -1 })
    expect(fake.sent.at(-1)).toBe('camera 1 1.2 [5500,0]')
    await vi.waitFor(() => expect(ctl.view().cameras['atem:1'].find((c) => c.id === 'whiteBalance')?.text).toBe('5500 K'))
    await press({ kind: 'camera', source: 'atem:1', control: 'focus', auto: true })
    await press({ kind: 'cameraReset', source: 'atem:1' })
    expect(fake.sent.slice(-2)).toEqual(['camera 1 0.1 []', 'camera 1 8.7 []'])
    await expect(press({ kind: 'camera', source: 'atem:3', control: 'gain', value: 1 })).rejects.toThrow(/no such control/)
  })

  it('outputs, the multiview, macros and its own streaming and recording', async () => {
    await press({ kind: 'out', out: '1', source: 'atem:10010' })
    expect(now().outs[1].source).toBe('atem:10010')
    await press({ kind: 'multiviewWindow', window: 15, source: 'atem:3010' })
    expect(now().multiview?.windows[15]).toEqual({ index: 15, source: 'atem:3010' })
    await press({ kind: 'macro', id: '1' })
    expect(now().macroRunning).toBe('1')
    await press({ kind: 'macroStop' })
    await press({ kind: 'macroRecord', id: '4', name: 'Baptism' })
    expect(now()).toMatchObject({ macroRunning: null, macroRecording: '4', macros: expect.arrayContaining([{ id: '4', name: 'Baptism' }]) })
    await press({ kind: 'macroRecordStop' })
    expect(now().macroRecording).toBeNull()
    await press({ kind: 'recording', on: true })
    expect(now().recording?.state).toBe('recording')
    await press({ kind: 'recordingSettings', name: 'Christmas', iso: true, switchDisk: true })
    expect(now().recording).toMatchObject({ name: 'Christmas', iso: true })
    await press({ kind: 'recording', on: false })
    await press({ kind: 'streaming', on: true })
    await vi.waitFor(() => expect(now().streaming).toMatchObject({ state: 'streaming', kbps: 6000 }))
    await press({ kind: 'streaming', on: false })
    expect(now().streaming?.state).toBe('idle')
  })

  it('refuses what the switcher does not have, and says what it has', async () => {
    await expect(press({ kind: 'program', source: 'atem:99' })).rejects.toThrow(/not a source on the switcher/)
    await expect(press({ kind: 'program', source: 'cam:1' })).rejects.toThrow(/not a source on the switcher/)
    await expect(press({ kind: 'keyOnAir', key: 4, on: true })).rejects.toThrow(/4 upstream keys/)
    await expect(press({ kind: 'dskOnAir', dsk: 2, on: true })).rejects.toThrow(/2 downstream keys/)
    await expect(press({ kind: 'macro', id: '7' })).rejects.toThrow(/no such macro/)
    await expect(press({ kind: 'audio', channel: '42', mix: 'on' })).rejects.toThrow(/not a sound on the switcher/)
    await expect(press({ kind: 'out', out: '2', source: 'atem:1' })).rejects.toThrow(/2 outputs/)
    await expect(press({ kind: 'nope' } as never)).rejects.toThrow(/no such control/)
  })

  it('a dropped switcher is lost, not off, and comes back', () => {
    fake.drop()
    expect(ctl.view()).toMatchObject({ status: 'lost', cameras: {} })
    fake.rejoin()
    expect(ctl.view().status).toBe('connected')
    expect(Object.keys(ctl.view().cameras)).toHaveLength(2)
  })

  it('nothing is sent with no switcher', async () => {
    const c = new AtemController(() => new FakeAtem(), { view: () => undefined })
    await expect(c.command({ kind: 'cut' })).rejects.toThrow(/No switcher is connected/)
  })
})

describe('the real library', () => {
  it('has every method the controller calls, as the pretend switcher does', async () => {
    const { Atem } = await import('atem-connection')
    const real = new Atem({ disableMultithreaded: true }) as unknown as Record<string, unknown>
    const pretend = new FakeAtem() as unknown as Record<string, unknown>
    const { readFileSync } = await import('node:fs')
    const calls = [...new Set([...readFileSync('src/main/services/stream/atem.ts', 'utf8').matchAll(/\batem\.(\w+)\(/g)].map((m) => m[1]))]
    expect(calls.length).toBeGreaterThan(50)
    for (const name of calls) {
      expect(typeof real[name], `atem-connection has ${name}`).toBe('function')
      expect(typeof pretend[name], `the pretend switcher has ${name}`).toBe('function')
    }
    await (real.destroy as () => Promise<void>)()
  })

  it('a switcher that is not there leaves it connecting, and says so', async () => {
    const { Atem } = await import('atem-connection')
    const ctl = new AtemController(() => new Atem({ disableMultithreaded: true }) as never, { view: () => undefined })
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
