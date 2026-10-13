/**
 * Video and audio inputs by device (13 Oct): two identical cameras, which
 * share a name, kept and opened apart; why a device would not open; and what
 * a Video input layer draws where it has no input.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { VideoInput } from '@shared/types'
import { coerceInputs } from '@shared/inputs'
import { MissingDevice, deviceFailure, openCamera, openSound } from '@/stream/devices'
import { inputDeviceOf, inputDeviceOptions, inputDeviceValue } from '@/hooks/useDevices'
import { LiveInput, VideoInputs } from '@/components/slide/LiveInput'

const cam = (deviceId: string, label: string, kind: MediaDeviceKind = 'videoinput'): MediaDeviceInfo =>
  ({ deviceId, label, kind, groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo

/** The system's devices, and what each open asked for. */
const plug = (devices: MediaDeviceInfo[]): Array<MediaStreamConstraints> => {
  const asked: MediaStreamConstraints[] = []
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: async () => devices,
      getUserMedia: async (c: MediaStreamConstraints) => {
        asked.push(c)
        return { getTracks: () => [] } as unknown as MediaStream
      }
    }
  })
  return asked
}
const exactId = (c: MediaStreamConstraints | undefined, kind: 'video' | 'audio'): unknown =>
  ((c?.[kind] as MediaTrackConstraints | undefined)?.deviceId as { exact?: string } | undefined)?.exact

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('two devices with the same name', () => {
  it('settings keep which of them an input is, and read inputs saved before it the same', () => {
    const inputs = coerceInputs({
      video: [
        { id: 'a', device: 'USB capture' },
        { id: 'b', device: 'USB capture', deviceIndex: 1 },
        { id: 'c', device: 'USB capture', deviceIndex: 0 },
        { id: 'd', device: 'USB capture', deviceIndex: -2 },
        { id: 'e', device: 'USB capture', deviceIndex: 1.5 },
        { id: 'f', device: 'USB capture', deviceIndex: '1' }
      ],
      audio: [
        { id: 'm', device: 'Line in', deviceIndex: 2 },
        { id: 'n', device: 'Line in' }
      ]
    })
    expect(inputs.video.map((v) => v.deviceIndex)).toEqual([undefined, 1, undefined, undefined, undefined, undefined])
    expect('deviceIndex' in inputs.video[0]).toBe(false)
    expect('deviceIndex' in inputs.video[2]).toBe(false)
    expect(inputs.audio).toEqual([
      { id: 'm', name: 'Audio input 1', device: 'Line in', deviceIndex: 2 },
      { id: 'n', name: 'Audio input 2', device: 'Line in' }
    ])
  })

  it('opens the one an input names, in the order the system lists them', async () => {
    const asked = plug([cam('one', 'USB capture'), cam('web', 'Webcam'), cam('two', 'USB capture'), cam('mic-a', 'Line in', 'audioinput'), cam('mic-b', 'Line in', 'audioinput')])
    const size = { width: 1920, height: 1080, fps: 30 }
    await openCamera('USB capture', size)
    await openCamera('USB capture', size, 1)
    await openSound('Line in', 1)
    expect(asked.slice(0, 2).map((c) => exactId(c, 'video'))).toEqual(['one', 'two'])
    expect(exactId(asked[2], 'audio')).toBe('mic-b')
  })

  it('says the second of two is not plugged in when only one is, rather than opening the other', async () => {
    plug([cam('one', 'USB capture'), cam('web', 'Webcam')])
    const size = { width: 1920, height: 1080, fps: 30 }
    await expect(openCamera('USB capture', size, 1)).rejects.toBeInstanceOf(MissingDevice)
    await expect(openCamera('Webcam', size, 1)).rejects.toBeInstanceOf(MissingDevice)
  })

  it('says a device is not plugged in when none has its name, and why one would not open', async () => {
    plug([cam('one', 'USB capture')])
    await expect(openCamera('Pulpit camera', { width: 1280, height: 720, fps: 30 })).rejects.toBeInstanceOf(MissingDevice)
    expect(deviceFailure(new MissingDevice('Pulpit camera'))).toBe('missing')
    expect(deviceFailure(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))).toBe('denied')
    expect(deviceFailure(Object.assign(new Error('Could not start video source'), { name: 'NotReadableError' }))).toBe('busy')
    expect(deviceFailure('anything')).toBe('busy')
  })

  it('Settings → Inputs offers each apart, and keeps the one saved while it is unplugged', () => {
    const list = [
      { id: '1', label: 'USB capture' },
      { id: '2', label: 'Webcam' },
      { id: '3', label: 'USB capture' }
    ]
    const options = inputDeviceOptions(list, { device: 'USB capture', deviceIndex: 1 })
    expect(options.map((o) => o.label)).toEqual(['USB capture', 'Webcam', 'USB capture (2)'])
    expect(new Set(options.map((o) => o.value)).size).toBe(3)
    // A single device's value is its name, as before.
    expect(options[1].value).toBe('Webcam')
    expect(inputDeviceValue({ device: 'USB capture', deviceIndex: 1 })).toBe(options[2].value)
    expect(inputDeviceValue({ device: 'USB capture' })).toBe(options[0].value)
    // Chosen, the first of a name keeps no index, so a later pick of the first clears one saved.
    expect(inputDeviceOf(options[2])).toEqual({ device: 'USB capture', deviceIndex: 1 })
    expect(inputDeviceOf(options[0])).toEqual({ device: 'USB capture', deviceIndex: undefined })

    expect(inputDeviceOptions(list, { device: 'Old camera' }).at(-1)).toMatchObject({ label: 'Old camera (not plugged in)', device: 'Old camera', deviceIndex: 0 })
    expect(inputDeviceOptions(list.slice(0, 2), { device: 'USB capture', deviceIndex: 1 }).at(-1)).toMatchObject({ label: 'USB capture (2) (not plugged in)', deviceIndex: 1 })
    expect(inputDeviceOptions(list, { device: '' })).toHaveLength(3)
  })
})

describe('a Video input layer with no input', () => {
  const input: VideoInput = { id: 'cam', name: 'Pulpit camera', device: 'USB capture', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false }
  const draw = (inputId: string | null, value: { live: boolean; showMissing?: boolean }): string => {
    // Drawn without a window: React says the camera's layout effect does not run here, which is the point.
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      return renderToStaticMarkup(
        React.createElement(VideoInputs.Provider, { value: { inputs: [input], ...value } }, React.createElement(LiveInput, { inputId, fit: 'cover' }))
      )
    } finally {
      quiet.mockRestore()
    }
  }

  it('draws nothing on the screens, for none picked or one since removed', () => {
    expect(draw(null, { live: true, showMissing: false })).toBe('')
    expect(draw('removed', { live: true, showMissing: false })).toBe('')
    expect(draw('cam', { live: true, showMissing: false })).toContain('data-video-input="cam"')
  })

  it('shows where it goes in thumbnails and the operator’s previews', () => {
    expect(draw(null, { live: false })).toContain('data-video-input-placeholder')
    expect(draw('cam', { live: false })).toContain('Pulpit camera')
    expect(draw(null, { live: true, showMissing: true })).toContain('Video input')
    expect(draw('removed', { live: true, showMissing: true })).toContain('data-video-input-placeholder')
  })
})
