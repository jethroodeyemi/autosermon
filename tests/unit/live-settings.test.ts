/**
 * The Recorder and Stream pages became one, Live: a settings file from before
 * (version 8) read as one now. Its cameras and sound join Settings → Inputs,
 * and whatever named a camera names it still.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ dialog: {}, safeStorage: { isEncryptionAvailable: () => false } }))

import { migrateSettings } from '../../src/main/services/settings'
import { coerceStreamSettings } from '../../src/shared/stream'
import { coerceInputs } from '../../src/shared/inputs'
import type { StreamSettings, VideoInput, AudioInput } from '../../src/shared/types'

type File = Record<string, any>
const from8 = (file: File): { stream: StreamSettings; inputs: { video: VideoInput[]; audio: AudioInput[] }; raw: File } => {
  const raw = migrateSettings({ version: 8, ...structuredClone(file) }) as File
  expect(raw.version).toBe(9)
  return { raw, stream: coerceStreamSettings(raw.stream), inputs: coerceInputs(raw.inputs) }
}

const old = {
  stream: {
    switcher: 'app',
    cameras: [
      { id: 'pulpit', name: 'Pulpit', device: 'USB Camera' },
      { id: 'wide', name: 'Wide', device: 'Cam Link 4K', deviceIndex: 1 }
    ],
    audioDevice: 'USB Audio',
    overlayOutputId: 'livestream',
    transition: { style: 'mix', durationMs: 800 },
    auto: {
      mode: 'auto',
      lead: 'cam:pulpit',
      media: 'slides',
      rules: [
        { id: 'r1', enabled: true, kind: 'cover', watch: 'cam:wide', to: 'slides', afterSeconds: 6, backSeconds: 3 },
        { id: 'r2', enabled: true, kind: 'activity', sources: ['cam:pulpit', 'cam:wide'], level: 'high', afterSeconds: 2, maxSeconds: 12 },
        { id: 'r3', enabled: true, kind: 'event', event: 'scripture', to: 'cam:wide', holdSeconds: 10 }
      ]
    }
  },
  inputs: {
    video: [
      { id: 'cap', name: 'Capture card', device: 'Decklink', resolution: '1080', frameRate: 60, audioInputId: null, mirror: false },
      { id: 'side', name: 'Side camera', device: 'Cam Link 4K', deviceIndex: 1, resolution: 'auto', frameRate: 30, audioInputId: 'desk', mirror: true }
    ],
    audio: [{ id: 'desk', name: 'Desk', device: 'Scarlett' }]
  },
  recorder: { cameraId: 'abc', videoAudioId: 'def', audioId: 'ghi', outputFolder: 'D:/Recordings', videoBitrate: 8_000_000, audioOnlyEnabled: true },
  features: { slides: true, timer: true, bible: false, recorder: false, stream: true }
}

describe('a church that streamed', () => {
  it('has its stream’s cameras first in Settings → Inputs, one that was in both once', () => {
    const { inputs } = from8(old)
    expect(inputs.video.map((v) => [v.id, v.name, v.device, v.deviceIndex])).toEqual([
      ['pulpit', 'Pulpit', 'USB Camera', undefined],
      ['side', 'Side camera', 'Cam Link 4K', 1],
      ['cap', 'Capture card', 'Decklink', undefined]
    ])
    // The one already there keeps everything set on it.
    expect(inputs.video[1]).toMatchObject({ mirror: true, audioInputId: 'desk' })
  })

  it('names them still in the lead, the media feed and the rules', () => {
    const { stream } = from8(old)
    expect(stream.auto).toMatchObject({ mode: 'auto', lead: 'cam:pulpit', media: 'slides' })
    expect(stream.auto.rules).toMatchObject([
      { kind: 'cover', watch: 'cam:side', to: 'slides' },
      { kind: 'activity', sources: ['cam:pulpit', 'cam:side'] },
      { kind: 'event', to: 'cam:side' }
    ])
  })

  it('hears the sound it streamed and no other, with an ATEM’s program too', () => {
    const { stream, inputs } = from8(old)
    expect(inputs.audio).toEqual([
      { id: 'desk', name: 'Desk', device: 'Scarlett' },
      { id: 'live-sound', name: 'USB Audio', device: 'USB Audio' }
    ])
    expect(stream.panel.audio.channels).toEqual({ desk: { mix: 'off', gainDb: 0, delayMs: 0 }, 'live-sound': { mix: 'on', gainDb: 0, delayMs: 0 } })
    expect(stream.atem.programAudio).toBe('live-sound')
  })

  it('uses the input already there when the sound is one of them', () => {
    const { stream, inputs } = from8({ ...old, stream: { ...old.stream, audioDevice: 'Scarlett' } })
    expect(inputs.audio.map((a) => a.id)).toEqual(['desk'])
    expect(stream.panel.audio.channels.desk.mix).toBe('on')
    expect(stream.atem.programAudio).toBe('desk')
  })

  it('keeps the screen over the cameras as downstream key 1, on air, and the transition’s length', () => {
    const { stream } = from8(old)
    expect(stream.panel.dsks[0]).toMatchObject({ fill: 'screen:livestream', onAir: true })
    expect(stream.panel).toMatchObject({ style: 'mix', rates: { mix: 800 } })
    expect(stream.inputsAdded).toBe(true)
  })

  it('has one page for the two, shown when either was, and the recorder’s own settings', () => {
    const { raw } = from8(old)
    expect(raw.features).toEqual({ slides: true, timer: true, bible: false, live: true })
    expect(raw.recorder).toEqual({ outputFolder: 'D:/Recordings', videoBitrate: 8_000_000, audioOnlyEnabled: true })
    expect(from8({ features: { recorder: false, stream: false } }).raw.features).toEqual({ live: false })
    expect(Object.keys(raw.stream)).not.toEqual(expect.arrayContaining(['cameras']))
  })
})

describe('a church that had never streamed', () => {
  it('starts as a new one does: nothing on the switcher, and the cameras plugged in still to be added', () => {
    const { stream, inputs } = from8({ stream: {}, inputs: { video: [], audio: [] } })
    expect(stream).toEqual(coerceStreamSettings({}))
    expect(inputs).toEqual({ video: [], audio: [] })
    expect(stream.inputsAdded).toBe(false)
  })

  it('is not given inputs it did not choose when it has some for its screens', () => {
    const { stream } = from8({ inputs: old.inputs })
    expect(stream.inputsAdded).toBe(true)
    expect(stream.panel.audio.channels).toEqual({ desk: { mix: 'off', gainDb: 0, delayMs: 0 } })
  })
})
