/**
 * Video inputs and the audio layer (12 Oct): the inputs as settings keep
 * them, a video input on the layer beneath the media, and the Audio tab's
 * player as the program keeps it — where the track is, its queue, Repeat,
 * and what happens when it runs out.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServiceContext } from '../../src/main/context'
import type { MediaAsset, ProgramState, Settings } from '../../src/shared/types'
import { defaultSettings } from '@shared/defaults'
import { coerceInputs, resolutionSize } from '@shared/inputs'
import { coerceOutputLayers } from '@shared/props'

vi.mock('electron', () => {
  const display = {
    id: 1,
    label: 'Screen',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    internal: true
  }
  return {
    screen: {
      getAllDisplays: () => [display],
      getPrimaryDisplay: () => display,
      on: () => undefined,
      removeListener: () => undefined
    }
  }
})

const { default: program } = await import('../../src/main/services/program')

describe('the inputs as settings keep them', () => {
  it('keeps every entry whole and each id once, with defaults for what is missing', () => {
    const inputs = coerceInputs({
      video: [
        { id: 'cam', name: ' Pulpit ', device: 'USB camera', resolution: '2160', frameRate: 60, audioInputId: 'mic', mirror: true },
        { id: 'cam', name: 'Twice' },
        { id: 'card', resolution: '480', frameRate: 25 },
        { name: 'No id' },
        'junk'
      ],
      audio: [{ id: 'mic', name: 'Desk', device: 'Line in' }, { id: '' }]
    })
    expect(inputs.video).toEqual([
      { id: 'cam', name: 'Pulpit', device: 'USB camera', resolution: '2160', frameRate: 60, audioInputId: 'mic', mirror: true },
      { id: 'card', name: 'Video input 3', device: '', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }
    ])
    expect(inputs.audio).toEqual([{ id: 'mic', name: 'Desk', device: 'Line in' }])
  })

  it('lets go of a sound input that has gone', () => {
    const inputs = coerceInputs({ video: [{ id: 'cam', audioInputId: 'gone' }], audio: [] })
    expect(inputs.video[0].audioInputId).toBeNull()
    expect(coerceInputs(undefined)).toEqual({ video: [], audio: [] })
  })

  it('asks the device for the size chosen; auto asks for 1080p', () => {
    expect(resolutionSize('720')).toEqual({ width: 1280, height: 720 })
    expect(resolutionSize('2160')).toEqual({ width: 3840, height: 2160 })
    expect(resolutionSize('auto')).toEqual({ width: 1920, height: 1080 })
  })

  it('a screen paints the video input layer unless it was switched off', () => {
    expect(coerceOutputLayers({}).videoInput).toBe(true)
    expect(coerceOutputLayers({ videoInput: false }).videoInput).toBe(false)
  })
})

/* ------------------------------------------------------------ the program */

type Handlers = Record<string, (...args: unknown[]) => Promise<unknown>>

const track = (id: string, kind: MediaAsset['kind'] = 'audio'): MediaAsset => ({ id, name: id, kind, file: `${id}.mp3`, mime: 'audio/mpeg', size: 1, tags: [], createdAt: 0 })
let assets: MediaAsset[]
let settings: Settings
let handlers: Handlers

const start = (): void => {
  assets = [track('one'), track('two'), track('three'), track('picture', 'image')]
  settings = defaultSettings()
  settings.inputs = { video: [{ id: 'cam', name: 'Pulpit', device: 'USB camera', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }], audio: [] }
  handlers = {}
  program.register({
    settings: () => settings,
    onSettingsChanged: () => () => undefined,
    handle: (key: string, fn: (...args: unknown[]) => Promise<unknown>) => {
      handlers[key] = fn
    },
    emit: () => undefined,
    toast: vi.fn(),
    patchSettings: vi.fn(async () => settings),
    services: { media: { get: (id: string) => assets.find((a) => a.id === id) }, library: { getItem: () => undefined } }
  } as unknown as ServiceContext)
}

const call = (key: string, ...args: unknown[]): Promise<unknown> => handlers[key](...args)
const state = async (): Promise<ProgramState> => (await call('program:state')) as ProgramState
const transport = (command: unknown): Promise<unknown> => call('program:audioTransport', command)

beforeEach(async () => {
  vi.useRealTimers()
  start()
  await call('program:clear')
  await call('program:clearAudio')
  await call('program:clearVideoInput')
})

describe('the video input layer', () => {
  it('puts an input from Settings → Inputs up, keeps its time when sent again, and takes it down', async () => {
    await call('program:showVideoInput', 'cam')
    const at = (await state()).videoInput?.at
    expect((await state()).videoInput?.inputId).toBe('cam')
    await call('program:showVideoInput', 'cam')
    expect((await state()).videoInput?.at).toBe(at)
    expect((await state()).videoInputs?.map((v) => v.name)).toEqual(['Pulpit'])
    await call('program:clearVideoInput')
    expect((await state()).videoInput).toBeNull()
  })

  it('refuses an input that is not in the settings', async () => {
    await expect(call('program:showVideoInput', 'nope')).rejects.toThrow(/Settings → Inputs/)
  })

  it('goes with Clear all', async () => {
    await call('program:showVideoInput', 'cam')
    await call('program:playAudio', 'one')
    await call('program:clear')
    expect((await state()).videoInput).toBeNull()
    expect((await state()).audio).toBeNull()
  })
})

describe('the audio layer', () => {
  it('plays an audio file only, from the start, in the queue it was given', async () => {
    await expect(call('program:playAudio', 'picture')).rejects.toThrow(/not an audio file/)
    await call('program:playAudio', 'two', ['one', 'two', 'picture', 'gone', 'three'])
    expect((await state()).audio).toMatchObject({ assetId: 'two', queue: ['one', 'two', 'three'], volume: 1, repeat: false })
    // A queue without the track is the track alone.
    await call('program:playAudio', 'one', ['two'])
    expect((await state()).audio?.queue).toEqual(['one'])
  })

  it('pauses where it is, seeks, and plays on from there', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    await call('program:playAudio', 'one')
    vi.setSystemTime(1_000_000 + 4_000)
    await transport({ action: 'pause' })
    expect((await state()).audio?.pausedAt).toBe(4)
    await transport({ action: 'seek', seconds: 10 })
    expect((await state()).audio?.pausedAt).toBe(10)
    await transport({ action: 'play' })
    const audio = (await state()).audio!
    expect(audio.pausedAt).toBeUndefined()
    expect((Date.now() - audio.startedAt) / 1000).toBe(10)
  })

  it('keeps the volume and Repeat for the next track played', async () => {
    await call('program:playAudio', 'one')
    await transport({ action: 'volume', level: 1.7 })
    expect((await state()).audio?.volume).toBe(1)
    await transport({ action: 'volume', level: 0.3 })
    await transport({ action: 'repeat', on: true })
    await call('program:playAudio', 'two')
    expect((await state()).audio).toMatchObject({ assetId: 'two', volume: 0.3, repeat: true })
  })

  it('runs through the queue as each track ends, and stops at the end unless Repeat is on', async () => {
    await call('program:playAudio', 'one', ['one', 'two'])
    await transport({ action: 'ended' })
    expect((await state()).audio?.assetId).toBe('two')
    await transport({ action: 'ended' })
    expect((await state()).audio).toBeNull()

    await call('program:playAudio', 'two', ['one', 'two'])
    await transport({ action: 'repeat', on: true })
    await transport({ action: 'ended' })
    expect((await state()).audio?.assetId).toBe('one')
  })

  it('Next goes round; Previous starts the track again once it is under way', async () => {
    vi.useFakeTimers({ now: 2_000_000 })
    await call('program:playAudio', 'three', ['one', 'two', 'three'])
    await transport({ action: 'next' })
    expect((await state()).audio?.assetId).toBe('one')
    await transport({ action: 'previous' })
    expect((await state()).audio?.assetId).toBe('three')
    vi.setSystemTime(2_000_000 + 8_000)
    await transport({ action: 'previous' })
    const audio = (await state()).audio!
    expect(audio.assetId).toBe('three')
    expect(audio.startedAt).toBe(Date.now())
  })

  it('passes over a track deleted since the queue was made', async () => {
    await call('program:playAudio', 'one', ['one', 'two', 'three'])
    assets = assets.filter((a) => a.id !== 'two')
    await transport({ action: 'next' })
    expect((await state()).audio).toMatchObject({ assetId: 'three', queue: ['one', 'three'] })
  })

  it('does nothing with nothing up, or a command it does not know', async () => {
    await transport({ action: 'play' })
    expect((await state()).audio).toBeNull()
    await call('program:playAudio', 'one')
    const before = (await state()).audio
    await transport({ action: 'shuffle' })
    await transport('play')
    expect((await state()).audio).toEqual(before)
  })
})
