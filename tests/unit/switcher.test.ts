/**
 * This computer's switcher as it is set (shared/switcher.ts): what it starts
 * as, and what is made of a file, a press or an assistant's answer that names
 * things it has not got.
 */
import { describe, expect, it } from 'vitest'
import {
  APP_SOUND,
  EFFECTS,
  PIP_POSITIONS,
  SUPER_LAYOUTS,
  appChannels,
  appSourceKey,
  appSources,
  channelDefault,
  channelShare,
  coercePanel,
  dbToGain,
  defaultKey,
  defaultPanel,
  defaultSuper,
  keyWith,
  pipPositionOf,
  stingWith,
  superBoxWith,
  superWith,
  withoutSource
} from '../../src/shared/switcher'

const cameras = [
  { id: 'a', name: 'Lead', audioInputId: null },
  { id: 'b', name: 'Wide', audioInputId: 'mic-b' }
]

describe('its sources', () => {
  it('are the first eight cameras, then its own', () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, name: `Camera ${i + 1}` }))
    const keys = appSources(nine).map((s) => s.key)
    expect(keys.slice(0, 8)).toEqual(['cam:c0', 'cam:c1', 'cam:c2', 'cam:c3', 'cam:c4', 'cam:c5', 'cam:c6', 'cam:c7'])
    expect(keys.slice(8)).toEqual(['slides', 'media:1', 'media:2', 'super', 'color:1', 'color:2', 'bars', 'black'])
  })

  it('are told from anything else a file could name', () => {
    for (const ok of ['cam:front-1', 'screen:out-2', 'slides', 'media:2', 'super', 'color:1', 'bars', 'black']) expect(appSourceKey(ok)).toBe(ok)
    for (const not of ['atem:3', '@lead', 'media:3', 'cam:', 'color', '', null, 7]) expect(appSourceKey(not)).toBeNull()
  })
})

describe('its set-up', () => {
  it('reads back as it was written', () => {
    const panel = defaultPanel()
    panel.style = 'wipe'
    panel.wipe = { ...panel.wipe, pattern: 'circle', softness: 0.2, border: 0.01, x: 0.3, reverse: true }
    panel.keys[1] = { ...defaultKey(), type: 'chroma', fill: 'cam:a', chroma: { ...defaultKey().chroma, color: '#0000ff', spill: 0.8 } }
    panel.dsks[0] = { ...panel.dsks[0], fill: 'screen:out-1', onAir: true }
    panel.players[0] = { assetId: 'asset-1', loop: false }
    panel.audio.channels.desk = { mix: 'afv', gainDb: -6, delayMs: 120 }
    panel.audio.headphones = { on: true, gainDb: -10, device: 'Headset' }
    expect(coercePanel(JSON.parse(JSON.stringify(panel)))).toEqual(panel)
  })

  it('is whole whatever it is read from', () => {
    for (const raw of [undefined, null, 'x', [], {}, { keys: 'x', dsks: [null], audio: { channels: [] }, super: 3 }]) expect(coercePanel(raw)).toEqual(defaultPanel())
    const odd = coercePanel({
      style: 'zoom',
      rates: { mix: -4, dip: 99_999 },
      wipe: { pattern: 'star', softness: 4 },
      colors: ['red', '#ABCDEF'],
      keys: [{ type: 'dve', fill: 'atem:4', dve: { size: 9, crop: { left: 7 } } }],
      audio: { channels: { 'bad id!': { mix: 'on' }, desk: { mix: 'loud', gainDb: 90 } }, masterDb: 'x' }
    })
    expect(odd.style).toBe('mix')
    expect(odd.rates).toMatchObject({ mix: 100, dip: 10_000 })
    expect(odd.wipe).toMatchObject({ pattern: 'leftToRight', softness: 0.5 })
    expect(odd.colors).toEqual(['#000000', '#abcdef'])
    expect(odd.keys[0].fill).toBeNull()
    expect(odd.keys[0].dve).toMatchObject({ size: 1, crop: { left: 0.95 } })
    expect(odd.audio.channels).toEqual({ desk: { mix: 'on', gainDb: 10, delayMs: 0 } })
    expect(odd.audio.masterDb).toBe(0)
  })

  it('a press sets what it names and nothing else', () => {
    const was = { ...defaultKey(), fill: 'cam:a' }
    const now = keyWith(was, { type: 'luma', luma: { clip: 0.4 } })
    expect(now).toEqual({ ...was, type: 'luma', luma: { ...was.luma, clip: 0.4 } })
    expect(keyWith(was, { fill: null }).fill).toBeNull()
    expect(keyWith(was, { fill: 'nonsense' }).fill).toBe('cam:a')
  })

  it('a stinger never changes the picture after its clip is over', () => {
    expect(stingWith({ player: 0, durationMs: 1000, triggerMs: 500, mixMs: 0 }, { durationMs: 400 })).toMatchObject({ durationMs: 400, triggerMs: 400 })
  })

  it('a camera taken away leaves what showed it empty', () => {
    const panel = defaultPanel()
    panel.dip = 'cam:a'
    panel.keys[0] = { ...panel.keys[0], fill: 'cam:a' }
    panel.super.boxes[0] = { ...panel.super.boxes[0], source: 'cam:a' }
    panel.super.boxes[1] = { ...panel.super.boxes[1], source: 'cam:b' }
    const left = withoutSource(panel, (key) => key === 'cam:a')
    expect(left.dip).toBe('color:1')
    expect(left.keys[0].fill).toBeNull()
    expect(left.super.boxes.map((b) => b.source)).toEqual([null, 'cam:b', null, null])
  })
})

describe('the panel’s buttons', () => {
  it('has twelve effects, each of a style the switcher has', () => {
    expect(EFFECTS).toHaveLength(12)
    expect(EFFECTS.every((e) => (e.style === 'wipe') === Boolean(e.pattern) && (e.style === 'dve') === Boolean(e.move))).toBe(true)
  })

  it('knows which Picture in picture place a key is in', () => {
    for (const p of PIP_POSITIONS) expect(pipPositionOf({ ...defaultKey(), dve: { ...defaultKey().dve, ...p.place } })).toBe(p.id)
    expect(pipPositionOf({ ...defaultKey(), dve: { ...defaultKey().dve, x: 0.4 } })).toBeNull()
    expect(pipPositionOf({ ...defaultKey(), type: 'luma' })).toBeNull()
  })
})

describe('the super source', () => {
  it('keeps what is in its boxes when a layout moves them', () => {
    const was = defaultSuper()
    was.boxes[2] = { ...was.boxes[2], source: 'cam:c', on: true }
    const four = superWith(was, { layout: 'four' })
    expect(four.boxes.every((b) => b.on)).toBe(true)
    expect(four.boxes[2]).toMatchObject({ source: 'cam:c', x: SUPER_LAYOUTS[4].boxes[2]!.x })
    expect(superWith(four, { layout: 'sideBySide' }).boxes.map((b) => b.on)).toEqual([true, true, false, false])
  })

  it('is never inside itself', () => {
    const box = defaultSuper().boxes[0]
    expect(superBoxWith({ ...box, source: 'cam:a' }, { source: 'super' }).source).toBe('cam:a')
    expect(superWith(defaultSuper(), { background: 'super' }).background).toBe('black')
  })
})

describe('its audio', () => {
  it('has each audio input, in its camera’s column where it comes in with one, the slides and the media players', () => {
    const channels = appChannels(cameras, [{ id: 'mic-b', name: 'Camera sound' }, { id: 'desk', name: 'Sound desk' }], { desk: { mix: 'on', gainDb: -3, delayMs: 80 } })
    expect(channels.map((c) => [c.id, c.source, c.mix])).toEqual([
      ['mic-b', 'cam:b', 'afv'],
      ['desk', null, 'on'],
      [APP_SOUND, 'slides', 'off'],
      ['media:1', 'media:1', 'afv'],
      ['media:2', 'media:2', 'afv']
    ])
    expect(channels[1]).toMatchObject({ gainDb: -3, delayMs: 80 })
    expect(channelDefault('desk', cameras).mix).toBe('on')
  })

  it('a channel that follows its camera is as loud as the camera is on air', () => {
    expect(channelShare('afv', 'cam:b', { 'cam:b': 0.25 })).toBe(0.25)
    expect(channelShare('afv', 'cam:b', {})).toBe(0)
    expect(channelShare('on', 'cam:b', {})).toBe(1)
    expect(channelShare('off', null, {})).toBe(0)
    // A microphone in nobody's column has nothing to follow.
    expect(channelShare('afv', null, {})).toBe(1)
  })

  it('reads a fader as sound: 0 dB is as it comes, the bottom is silence', () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(-6)).toBeCloseTo(0.501, 2)
    expect(dbToGain(-60)).toBe(0)
  })
})
